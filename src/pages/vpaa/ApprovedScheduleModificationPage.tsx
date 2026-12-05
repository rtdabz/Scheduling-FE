import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import SchedulePlacementComparison, { type SchedulePlacement, type SchedulePlacementChange } from '../../components/scheduling/SchedulePlacementComparison';
import { useToast } from '../../context/ToastContext';
import api from '../../lib/api';
import { apiErrorMessage, apiErrorStatus } from '../../lib/apiError';
import { publishLiveTopics } from '../../lib/liveUpdates';
import { scheduleLocationLabel } from '../../lib/scheduleLocation';
import WeeklyScheduleTimeline from './calendar/WeeklyScheduleTimeline';
import { buildStandardHours, CALENDAR_DAYS, courseCodeOf, findOverlaps, toMinutes, type CalendarSchedule } from './calendar/ganttLayout';

interface DraftState {
  id: string;
  revision: number;
  placements: Record<number, SchedulePlacement>;
}

interface ModificationDraft extends DraftState {
  semester: { id: number; academic_year: string; semester: string };
  schedules: CalendarSchedule[];
  rooms: { id: number; room_code: string; building?: string | null; room_type: string }[];
}

interface TimeslotSettings {
  settings?: { opening_time?: string; closing_time?: string; slot_interval?: number };
}

const APPROVED_SCHEDULES = '/schedules/approval?tab=approved';
const SECONDARY = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const PRIMARY = 'rounded-lg bg-primary px-3 py-2 text-xs font-bold text-white hover:brightness-90 disabled:opacity-50';
const FIELD = 'rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm';

const timeOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

const displayPlacement = (schedule: CalendarSchedule): SchedulePlacement => ({
  day: schedule.day, start_time: schedule.start_time, end_time: schedule.end_time,
  room_id: schedule.room_id ?? null, room_name: scheduleLocationLabel(schedule.mode, schedule.room?.room_code),
});

function failureMessages(error: unknown): string[] {
  const violations = (error as { response?: { data?: { violations?: { message?: string }[] } } })?.response?.data?.violations;
  const messages = violations?.map(({ message }) => message).filter((message): message is string => Boolean(message));
  return messages?.length ? [...new Set(messages)] : [apiErrorMessage(error, 'The schedule modification could not be saved.')];
}

export default function ApprovedScheduleModificationPage() {
  const { submissionId } = useParams();
  const [params] = useSearchParams();
  const semesterId = Number(params.get('semester'));
  const base = `/schedule-submissions/${submissionId}/modification`;
  const navigate = useNavigate();
  const { toast } = useToast();
  const [draft, setDraft] = useState<ModificationDraft | null>(null);
  const [settings, setSettings] = useState<TimeslotSettings['settings']>();
  const [errors, setErrors] = useState<string[]>([]);
  const [stale, setStale] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const mutating = useRef(false);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<CalendarSchedule | null>(null);
  const [review, setReview] = useState(false);
  const [reason, setReason] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void Promise.resolve().then(async () => {
      if (signal.aborted) return;
      try {
        const [result, timeslots] = await Promise.all([
          api.post<{ data: ModificationDraft }>(base, { expected_active_semester_id: semesterId }, { signal }),
          api.get<TimeslotSettings>('/timeslots', { signal }).catch(() => null),
        ]);
        if (signal.aborted) return;
        setSettings(timeslots?.data.settings);
        setDraft(result.data.data);
      } catch (error) {
        if (!signal.aborted) setErrors(failureMessages(error));
      }
    });
    return () => controller.abort();
  }, [attempt, base, semesterId]);

  const schedules = useMemo(() => draft?.schedules.map((schedule) => {
    const placement = draft.placements[schedule.id];
    if (!placement) return schedule;
    const room = draft.rooms.find((candidate) => candidate.id === placement.room_id);
    return { ...schedule, ...placement, room: room ?? (schedule.room_id === placement.room_id ? schedule.room : null) };
  }) ?? [], [draft]);
  const overlaps = useMemo(() => findOverlaps(schedules), [schedules]);
  const canPlace = (schedule: CalendarSchedule, day: string, start: number, end: number, roomId: number | null) => (
    !schedules.some((other) => other.id !== schedule.id && other.day === day
      && !(schedule.split_group_id && schedule.split_group_id === other.split_group_id)
      && (toMinutes(other.start_time) ?? Infinity) < end && (toMinutes(other.end_time) ?? 0) > start
      && ((schedule.section_id != null && schedule.section_id === other.section_id)
        || (schedule.faculty_id != null && schedule.faculty_id === other.faculty_id)
        || (roomId !== null && roomId === other.room_id && schedule.mode === 'on-site' && other.mode === 'on-site')))
  );
  const changes: SchedulePlacementChange[] = draft ? schedules.flatMap((schedule, index) => draft.placements[schedule.id] ? [{
    schedule_id: schedule.id,
    course_code: courseCodeOf(schedule),
    section_name: schedule.section?.section_name ?? null,
    before: displayPlacement(draft.schedules[index]),
    after: displayPlacement(schedule),
  }] : []) : [];

  const restart = () => {
    setStale(false);
    setErrors([]);
    setDraft(null);
    setSelected(null);
    setReview(false);
    setReason('');
    setAttempt((value) => value + 1);
  };

  const mutate = async (operation: (current: ModificationDraft) => Promise<void>) => {
    if (!draft || mutating.current) return;
    mutating.current = true;
    setBusy(true);
    setErrors([]);
    try {
      await operation(draft);
    } catch (error) {
      setErrors(failureMessages(error));
      if (apiErrorStatus(error) === 409) setStale(true);
    } finally {
      mutating.current = false;
      setBusy(false);
    }
  };

  const move = (schedule: CalendarSchedule, day: string, start: string, roomId: number | null) => {
    if (stale) return;
    void mutate(async (current) => {
      const { data } = await api.patch<{ data: DraftState }>(`${base}/${current.id}`, {
        expected_active_semester_id: semesterId,
        revision: current.revision,
        meeting: { id: schedule.id, day, start_time: start, room_id: roomId },
      });
      setDraft({ ...current, ...data.data });
      setSelected(null);
    });
  };

  const confirm = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (stale || !reason.trim()) return;
    void mutate(async (current) => {
      await api.post(`${base}/${current.id}/confirm`, {
        expected_active_semester_id: semesterId, revision: current.revision, reason: reason.trim(), confirmed: true,
      });
      publishLiveTopics(['schedules', 'approvals', 'assignments', 'faculty']);
      toast.success('Schedule updated', 'The changes were published to the approved schedule.');
      navigate(APPROVED_SCHEDULES, { replace: true });
    });
  };

  const discard = () => void mutate(async (current) => {
    await api.delete(`${base}/${current.id}`);
    navigate(APPROVED_SCHEDULES, { replace: true });
  });

  const feedback = errors.length > 0 && (
    <div role="alert" className="space-y-1 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
      {errors.map((message) => <p key={message}>{message}</p>)}
      {stale && <button type="button" onClick={restart} className="font-bold underline">Start a new draft</button>}
    </div>
  );

  return (
    <main className="min-w-0 space-y-4" aria-label="Schedule modification">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-extrabold text-primary">Modify Schedule</h1>
          {draft && <p className="text-sm text-slate-600">{draft.schedules[0]?.department?.department_name} · Modification draft</p>}
        </div>
        {draft
          ? <button type="button" className={SECONDARY} onClick={discard} disabled={busy}>Discard draft</button>
          : <Link className={SECONDARY} to={APPROVED_SCHEDULES}>Approved schedules</Link>}
      </div>
      {!draft && (errors.length ? <>{feedback}<button type="button" className={SECONDARY} onClick={restart}>Retry</button></> : <p role="status">Preparing the modification draft…</p>)}
      {draft && (review ? (
        <form onSubmit={confirm} className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="font-extrabold text-primary">Review and confirm changes</h2>
          <SchedulePlacementComparison changes={changes} />
          {feedback}
          <label className="block text-sm font-bold text-slate-700">
            Modification reason
            <textarea required rows={3} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} className={`${FIELD} mt-1 block w-full font-normal`} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={SECONDARY} disabled={busy} onClick={() => setReview(false)}>Back to draft</button>
            <button type="submit" className={PRIMARY} disabled={busy || stale || !reason.trim()}>{busy ? 'Publishing…' : 'Confirm and publish'}</button>
          </div>
        </form>
      ) : (
        <WeeklyScheduleTimeline
          schedules={schedules}
          overlaps={overlaps}
          semester={draft.semester}
          standardHours={buildStandardHours(settings?.opening_time, settings?.closing_time, settings?.slot_interval)}
          isLoading={false}
          searchQuery={search}
          onSearchChange={setSearch}
          showRowGrouping
          onSelect={(schedule) => { if (!busy && !stale) setSelected(schedule); }}
          detailsOpen={selected !== null}
          placementEditor={{ enabled: !busy && !stale, canPlace, onMove: (schedule, day, start, roomId) => move(schedule, day, timeOf(start), roomId) }}
          notices={(
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-600">Drag a class to another day or time. Group rows by room to drop into a visible classroom, or select a class to enter its placement.</p>
                <button type="button" className={PRIMARY} disabled={!changes.length || busy || stale} onClick={() => setReview(true)}>Review changes ({changes.length})</button>
              </div>
              {busy && <p role="status" className="text-xs text-slate-600">Checking the proposed placement…</p>}
              {feedback}
              {selected && (
                <form key={selected.id} className="flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 px-3 py-2" onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  move(selected, String(form.get('day')), String(form.get('start')), form.get('room') ? Number(form.get('room')) : selected.room_id ?? null);
                }}>
                  <p className="self-center text-xs font-bold text-slate-700">{courseCodeOf(selected)} · {selected.section?.section_name}</p>
                  <label className="grid text-xs">Day<select name="day" defaultValue={selected.day} className={FIELD}>{CALENDAR_DAYS.map((day) => <option key={day}>{day}</option>)}</select></label>
                  <label className="grid text-xs">Start time<input name="start" type="time" required defaultValue={selected.start_time.slice(0, 5)} className={FIELD} /></label>
                  {selected.mode !== 'online' && (
                    <label className="grid text-xs">Classroom
                      <select name="room" defaultValue={selected.room_id ?? ''} className={`${FIELD} max-w-[15rem]`}>
                        <option value={selected.room_id ?? ''}>Keep {selected.room?.room_code ?? 'current classroom'}</option>
                        {draft.rooms.filter((room) => room.id !== selected.room_id && (selected.mode === 'field'
                          ? room.room_type === 'field' : !['online', 'field'].includes(room.room_type))).map((room) => (
                          <option key={room.id} value={room.id}>{room.room_code}{room.building ? ` · ${room.building}` : ''}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <button type="submit" className={SECONDARY} disabled={busy || stale}>Check and move</button>
                  <button type="button" className={SECONDARY} disabled={busy} onClick={() => setSelected(null)}>Close</button>
                </form>
              )}
            </div>
          )}
        />
      ))}
    </main>
  );
}
