import { usePeriodConfirmation } from '../../hooks/usePeriodConfirmation';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  DoorOpen,
  Eye,
  History,
  Loader2,
  RefreshCw,
  Send,
  Trash2,
  Undo2,
  X,
  XCircle,
} from 'lucide-react';
import { buttonClass } from '../../components/ui/buttonStyles';
import DataTable from '../../components/ui/DataTable';
import Modal from '../../components/ui/Modal';
import TableActionButton from '../../components/ui/TableActionButton';
import { useDataTable } from '../../components/ui/useDataTable';
import { useToast } from '../../context/ToastContext';
import { useLiveRevision } from '../../hooks/useLiveRefresh';
import { apiErrorMessage } from '../../lib/apiError';
import api from '../../lib/api';
import { hasStoredCapability, isDepartmentOfficeUser, officeCanManageProgram } from '../../lib/storedUser';
import { useProgramAccess } from '../../hooks/useProgramAccess';
import { programLabel } from '../../lib/programLabel';
import type { Program } from '../../types/curriculum';
import WeeklyTimetableGrid, { GRID_SLOT_HEIGHT_PX } from '../../components/scheduling/WeeklyTimetableGrid';
import TimetablePanel from '../../components/scheduling/TimetablePanel';
import {
  TIMETABLE_BLOCK_BASE,
  TIMETABLE_BLOCK_META,
  TIMETABLE_BLOCK_STYLES,
  TIMETABLE_BLOCK_TITLE,
  TIMETABLE_CELL_STATE,
  TIMETABLE_SWATCH,
  timetableCellBorderClass,
} from '../../components/scheduling/timetableStyles';
import { FULL_DAY_NAMES, formatTime12h, gridOpeningMinutes, slotCount, slotMinutes, slotToTime24h } from '../../lib/timeGrid';
import {
  cancelRoomRequest,
  classesUnderGrant,
  fetchRoomOccupancy,
  formatDuration,
  formatSemester,
  fromMinutes,
  getOwnerId,
  REQUEST_DURATIONS,
  reviewRoomRequest,
  submitRoomRequest,
  toMinutes,
  windowConflicts,
  type RoomBorrowingStatus,
  type RoomOccupancyBlock,
  type RoomOccupancySchedule,
  type RoomRequest,
  type RoomRequestDecision,
  type RoomRequestMutationResult,
  type RoomRequestSemester,
  type RoomRequestStatus,
  type RoomRequestWindow,
} from '../../lib/roomRequests';
import { modalButton, modalControl, modalLabel, modalTextarea } from '../../components/ui/modalStyles';

export interface LendableRoom {
  id: number;
  room_code: string;
  building: string | null;
  department_id: number | null;
  department: { id: number; department_code: string; department_name: string } | null;
}

export type RequestsLoadStatus = 'loading' | 'ready' | 'stale' | 'error';

type ScheduleDay = (typeof FULL_DAY_NAMES)[number];
const REQUEST_TABS = ['sent', 'received', 'rejected'] as const;
type RequestsTab = (typeof REQUEST_TABS)[number];


const STATUS_STYLES: Record<RoomRequestStatus, string> = {
  pending: 'border-amber-200 bg-amber-50 text-amber-700',
  approved: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  rejected: 'border-red-200 bg-red-50 text-red-700',
  cancelled: 'border-gray-200 bg-gray-100 text-gray-600',
  revoked: 'border-orange-200 bg-orange-50 text-orange-700',
};

const fieldClass = `mt-1.5 ${modalTextarea()}`;
const labelClass = modalLabel.replace('mb-1.5 ', '');
const secondaryButton = modalButton.secondary;
const primaryButton = modalButton.primary;
const dangerButton = modalButton.dangerOutline;

const describeWindowLine = (window: RoomRequestWindow): string =>
  `${window.day}, ${formatTime12h(window.start_time)} – ${formatTime12h(window.end_time)}`;

const windowMinutes = (window: RoomRequestWindow): number =>
  toMinutes(window.end_time) - toMinutes(window.start_time);

const formatDate = (isoString?: string | null): string => {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
};

const shortSemester = (semester: { academic_year: string; semester: string } | null | undefined): string =>
  semester ? `${semester.semester} Sem · AY ${semester.academic_year}` : '—';

export function StatusBadge({ status }: { status: RoomRequestStatus }) {
  return (
    <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold capitalize whitespace-nowrap ${STATUS_STYLES[status]}`}>
      {status}
    </span>
  );
}

function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-2.5 flex items-center justify-between gap-2">
      <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#4e0a10]">{children}</h3>
      {aside}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border border-gray-100 bg-gray-50/70 px-3 py-2">
      <dt className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400">{label}</dt>
      <dd className="mt-0.5 break-words text-sm font-bold text-gray-800">{children}</dd>
    </div>
  );
}

function Notice({ tone, icon, children, action }: { tone: 'info' | 'success' | 'warning' | 'danger' | 'muted'; icon?: ReactNode; children: ReactNode; action?: ReactNode }) {
  const tones = {
    info: 'border-blue-200 bg-blue-50 text-blue-800',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    warning: 'border-amber-200 bg-amber-50 text-amber-800',
    danger: 'border-red-200 bg-red-50 text-red-800',
    muted: 'border-gray-200 bg-gray-50 text-gray-600',
  } as const;
  return (
    <div className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs font-semibold ${tones[tone]}`}>
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      <div className="min-w-0 flex-1 space-y-1">{children}</div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

function RetryButton({ onClick, label = 'Retry' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1 rounded-md border border-current/30 bg-white px-2.5 py-1 text-xs font-bold hover:bg-white/70 cursor-pointer">
      <RefreshCw size={12} /> {label}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Occupancy: loaded per room and semester, never reused across them. */
/* ------------------------------------------------------------------ */

interface OccupancyData {
  key: string;
  blocks: RoomOccupancyBlock[];
  schedules: RoomOccupancySchedule[];
  borrowing: RoomBorrowingStatus | null;
}

type OccupancyStatus = 'idle' | 'loading' | 'ready' | 'stale' | 'error';

function useOccupancy(roomId: number | null, semesterId: number | null) {
  const key = roomId !== null && semesterId !== null ? `${semesterId}:${roomId}` : null;
  const [data, setData] = useState<OccupancyData | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const liveRevision = useLiveRevision(['rooms', 'schedules', 'approvals']);

  useEffect(() => {
    if (key === null || roomId === null || semesterId === null) return;
    let active = true;
    fetchRoomOccupancy(roomId, semesterId)
      .then((response) => {
        if (!active) return;
        setData({ key, blocks: response.occupied, schedules: response.schedules, borrowing: response.borrowing ?? null });
        setFailure((current) => (current?.key === key ? null : current));
      })
      .catch((error) => {
        if (active) setFailure({ key, message: apiErrorMessage(error, "The room's timetable could not be loaded.") });
      });
    // A late response for a previous room or semester is ignored.
    return () => { active = false; };
  }, [key, roomId, semesterId, attempt, liveRevision]);

  const current = data?.key === key ? data : null;
  const failed = failure !== null && failure.key === key;
  const status: OccupancyStatus = key === null
    ? 'idle'
    : current
      ? (failed ? 'stale' : 'ready')
      : (failed ? 'error' : 'loading');

  return {
    status,
    blocks: current?.blocks ?? [],
    schedules: current?.schedules ?? [],
    /** Set while the owner's timetable still awaits final VPAA approval. */
    borrowingClosed: current?.borrowing?.open === false
      ? current.borrowing.message ?? 'This room is not yet available for borrowing.'
      : null,
    message: failed ? failure.message : null,
    retry: () => setAttempt((value) => value + 1),
  };
}

/* ------------------------------------------------------------------ */
/* Request Room                                                        */
/* ------------------------------------------------------------------ */

/** A recurring weekday window for the displayed semester, not a calendar date. */
export interface ScheduleChoice {
  day: string;
  start: string;
  duration: number;
}

const PICKER_SLOT_HEIGHT_PX = GRID_SLOT_HEIGHT_PX;

const durationLabel = (minutes: number): string =>
  REQUEST_DURATIONS.find((option) => option.minutes === minutes)?.label ?? formatDuration(minutes);

const choiceEnd = (choice: ScheduleChoice): string => fromMinutes(toMinutes(choice.start) + choice.duration);

const choiceWindow = (choice: ScheduleChoice): RoomRequestWindow => ({
  day: choice.day,
  start_time: choice.start,
  end_time: choiceEnd(choice),
});

/** Operating hours of the configured time grid, in minutes. */
const gridBounds = () => {
  const opening = gridOpeningMinutes();
  return { opening, closing: opening + slotCount() * slotMinutes() };
};

/** The whole interval must stay inside operating hours and clear every booking, compared to the minute. */
const fitsSchedule = (choice: ScheduleChoice, blocks: RoomOccupancyBlock[]): boolean => {
  const { opening, closing } = gridBounds();
  const start = toMinutes(choice.start);
  return start >= opening
    && start + choice.duration <= closing
    && windowConflicts(choiceWindow(choice), blocks).length === 0;
};

/** Places an interval on the grid at its exact minutes, even when it does not fall on slot boundaries. */
const exactPlacement = (dayIndex: number, startTime: string, endTime: string) => {
  const { opening, closing } = gridBounds();
  const step = slotMinutes();
  const from = Math.max(toMinutes(startTime), opening) - opening;
  const to = Math.min(toMinutes(endTime), closing) - opening;
  if (to <= from) return null;
  const firstRow = Math.floor(from / step);
  const lastRow = Math.ceil(to / step);
  return {
    gridColumn: dayIndex + 2,
    gridRow: `${firstRow + 2} / ${lastRow + 2}`,
    marginTop: ((from - firstRow * step) / step) * PICKER_SLOT_HEIGHT_PX,
    marginBottom: ((lastRow * step - to) / step) * PICKER_SLOT_HEIGHT_PX,
  };
};

type Occupancy = ReturnType<typeof useOccupancy>;

/** How usable the chosen time is, shown on the Request Room schedule card. */
type TimeState = 'checking' | 'unconfirmed' | 'closed' | 'conflict' | 'free';

const TIME_CARD_TONE: Record<TimeState, string> = {
  checking: 'border-slate-200',
  unconfirmed: 'border-red-200',
  closed: 'border-amber-200',
  conflict: 'border-red-300',
  free: 'border-[#C9952A]/45',
};

const TIME_STATUS_TONE: Record<TimeState, string> = {
  checking: 'border-slate-200 bg-slate-50 text-slate-600',
  unconfirmed: 'border-red-200 bg-red-50 text-red-700',
  closed: 'border-amber-200 bg-amber-50 text-amber-800',
  conflict: 'border-red-200 bg-red-50 text-red-700',
  free: 'border-[#C9952A]/25 bg-emerald-50/70 text-emerald-800',
};

function SchedulePickerModal({
  roomCode,
  semester,
  occupancy,
  initial,
  onCancel,
  onConfirm,
}: {
  roomCode: string;
  semester: RoomRequestSemester | null;
  occupancy: Occupancy;
  initial: ScheduleChoice | null;
  onCancel: () => void;
  onConfirm: (choice: ScheduleChoice) => void;
}) {
  const ids = useId();
  const [duration, setDuration] = useState<number>(initial?.duration ?? REQUEST_DURATIONS[0].minutes);
  const [pick, setPick] = useState<{ day: string; start: string } | null>(
    initial ? { day: initial.day, start: initial.start } : null,
  );
  const step = slotMinutes();
  const starts = useMemo(() => Array.from({ length: slotCount() }, (_, slot) => slotToTime24h(slot)), []);
  const isReady = occupancy.status === 'ready';
  const blocks = occupancy.blocks;
  const choice = pick ? { ...pick, duration } : null;
  const choiceFits = choice !== null && isReady && fitsSchedule(choice, blocks);
  const hasAnyStart = isReady && FULL_DAY_NAMES.some((day) => starts.some((start) => fitsSchedule({ day, start, duration }, blocks)));

  const selection = choice ? exactPlacement(FULL_DAY_NAMES.indexOf(choice.day as ScheduleDay), choice.start, choiceEnd(choice)) : null;

  const renderCell = (dayIndex: number, slot: number) => {
    const day = FULL_DAY_NAMES[dayIndex];
    const start = starts[slot];
    const end = fromMinutes(toMinutes(start) + step);
    const occupied = windowConflicts({ day, start_time: start, end_time: end }, blocks).length > 0;
    const startable = isReady && fitsSchedule({ day, start, duration }, blocks);
    const isPicked = pick?.day === day && pick.start === start;
    const label = `${day} ${formatTime12h(start)} to ${formatTime12h(fromMinutes(toMinutes(start) + duration))}`;
    return (
      <button
        key={`${day}-${start}`}
        type="button"
        disabled={!startable}
        aria-pressed={isPicked}
        aria-label={startable ? `Start ${label}` : `${label}, unavailable`}
        title={startable ? `Start here: ${formatTime12h(start)} – ${formatTime12h(fromMinutes(toMinutes(start) + duration))}` : occupied ? 'Booked' : 'Not enough free time before the next booking or closing time'}
        onClick={() => setPick({ day, start })}
        className={`${timetableCellBorderClass(slot)} transition-colors duration-100 motion-reduce:transition-none focus-visible:relative focus-visible:z-20 ${
          startable
            ? isPicked ? `cursor-pointer ${TIMETABLE_CELL_STATE.target}` : TIMETABLE_CELL_STATE.available
            : occupied
              ? `cursor-not-allowed ${TIMETABLE_CELL_STATE.idle}`
              : TIMETABLE_CELL_STATE.unavailable
        }`}
        style={{ gridColumn: dayIndex + 2, gridRow: slot + 2 }}
      />
    );
  };

  return (
    <Modal
      isOpen
      onClose={onCancel}
      title="Choose Schedule"
      description={`A weekly time in ${roomCode} for ${formatSemester(semester)} — the same weekday and time every week, not a single date.`}
      size="xl"
      className="!max-w-4xl"
      footer={
        <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs font-semibold text-gray-600" aria-live="polite">
            {choice && choiceFits
              ? <>Selected: <strong>{choice.day}, {formatTime12h(choice.start)} – {formatTime12h(choiceEnd(choice))}</strong> ({durationLabel(duration)})</>
              : choice && isReady
                ? `${choice.day} ${formatTime12h(choice.start)} does not fit ${durationLabel(duration)}. Pick another start.`
                : 'Pick a day and an available starting time.'}
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onCancel} className={secondaryButton}>Cancel</button>
            <button type="button" disabled={!choiceFits} onClick={() => choice && onConfirm(choice)} className={primaryButton}>
              <Check size={15} /> Confirm Schedule
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-3 p-4 font-sans sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <fieldset className="flex items-center gap-2">
            <legend className="sr-only">Duration</legend>
            <span aria-hidden="true" className={labelClass}>Duration</span>
            <div className="flex items-center gap-1 rounded-xl border border-gray-200 bg-gray-100/90 p-1">
              {REQUEST_DURATIONS.map((option) => (
                <label
                  key={option.minutes}
                  data-active={duration === option.minutes}
                  className={`selection-indicator cursor-pointer rounded-lg px-3 py-1.5 text-xs font-extrabold transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#5A1220]/30 ${
                    duration === option.minutes ? 'shadow-sm' : 'text-gray-500 hover:text-gray-800'
                  }`}
                >
                  <input
                    type="radio"
                    name={`${ids}-duration`}
                    value={option.minutes}
                    checked={duration === option.minutes}
                    onChange={() => setDuration(option.minutes)}
                    className="sr-only"
                  />
                  {option.label}
                </label>
              ))}
            </div>
          </fieldset>
        </div>

        <div role="status" aria-live="polite">
          {occupancy.status === 'error' && (
            <Notice tone="danger" icon={<XCircle size={14} />} action={<RetryButton onClick={occupancy.retry} />}>
              <p>The room’s timetable could not be loaded. {occupancy.message}</p>
              <p className="font-medium">No time is shown as free until it loads.</p>
            </Notice>
          )}
          {occupancy.status === 'stale' && (
            <Notice tone="warning" icon={<AlertTriangle size={14} />} action={<RetryButton onClick={occupancy.retry} />}>
              The timetable could not be refreshed. Retry before choosing a time.
            </Notice>
          )}
          {isReady && !hasAnyStart && (
            <Notice tone="muted" icon={<AlertTriangle size={14} />}>
              No free {durationLabel(duration)} window in {roomCode} this semester.
              {duration > REQUEST_DURATIONS[0].minutes && ' Try 1.5 hours.'}
            </Notice>
          )}
        </div>

        {occupancy.status !== 'error' && (
          // The modal header already names the room and semester, so the panel skips its title bar.
          <TimetablePanel
            legend={[{
              label: 'Slots',
              items: [
                { label: 'Available start', swatch: TIMETABLE_SWATCH.target },
                { label: 'Too short', swatch: TIMETABLE_SWATCH.unavailable },
                { label: 'Class', swatch: TIMETABLE_SWATCH.occupied },
                { label: 'Lent', swatch: TIMETABLE_SWATCH.borrowed },
                { label: 'Selected', swatch: TIMETABLE_SWATCH.requested },
              ],
            }]}
          >
            <WeeklyTimetableGrid
              days={FULL_DAY_NAMES}
              slotCount={slotCount()}
              slotHeight={PICKER_SLOT_HEIGHT_PX}
              minWidth={680}
              isLoading={occupancy.status === 'loading' || occupancy.status === 'idle'}
              renderCell={occupancy.status === 'loading' || occupancy.status === 'idle' ? undefined : renderCell}
            >
              {(isReady || occupancy.status === 'stale') && blocks.map((block, index) => {
                const placement = exactPlacement(FULL_DAY_NAMES.indexOf(block.day as ScheduleDay), block.start_time, block.end_time);
                if (!placement) return null;
                return (
                  <div
                    key={`${block.kind}-${block.day}-${block.start_time}-${index}`}
                    aria-hidden="true"
                    title={`${block.kind === 'grant' ? 'Lent' : 'Class'}: ${formatTime12h(block.start_time)} – ${formatTime12h(block.end_time)} · ${block.label || block.department_code || ''}`}
                    className={`${TIMETABLE_BLOCK_BASE} pointer-events-none z-10 px-1.5 py-0.5 ${TIMETABLE_BLOCK_STYLES[block.kind === 'grant' ? 'borrowed' : 'occupied']}`}
                    style={placement}
                  >
                    <span className={`block truncate ${TIMETABLE_BLOCK_TITLE}`}>{block.label || block.department_code}</span>
                    <span className={`block truncate ${TIMETABLE_BLOCK_META}`}>{formatTime12h(block.start_time)}–{formatTime12h(block.end_time)}</span>
                  </div>
                );
              })}
              {selection && (
                <div
                  aria-hidden="true"
                  className={`${TIMETABLE_BLOCK_BASE} pointer-events-none z-20 px-1.5 py-0.5 ${TIMETABLE_BLOCK_TITLE} ${
                    choiceFits ? TIMETABLE_BLOCK_STYLES.selected : TIMETABLE_BLOCK_STYLES.invalid
                  }`}
                  style={selection}
                >
                  {choice && <>{formatTime12h(choice.start)}–{formatTime12h(choiceEnd(choice))}</>}
                </div>
              )}
            </WeeklyTimetableGrid>
          </TimetablePanel>
        )}
        <p className="text-[11px] font-semibold text-gray-400">
          Click a starting time. The whole {durationLabel(duration)} must be free and end by {formatTime12h(fromMinutes(gridBounds().closing))}.
        </p>
      </div>
    </Modal>
  );
}

export function RequestRoomModal({
  room,
  semester,
  initialChoice = null,
  onClose,
  onSubmitted,
}: {
  room: LendableRoom;
  semester: RoomRequestSemester | null;
  /** A free slot picked from the room's availability list; still re-checked before sending. */
  initialChoice?: ScheduleChoice | null;
  onClose: () => void;
  onSubmitted: (result: RoomRequestMutationResult) => void;
}) {
  const { toast } = useToast();
  const ids = useId();
  const [choice, setChoice] = useState<ScheduleChoice | null>(initialChoice);
  const [isPicking, setIsPicking] = useState(false);
  const scheduleButtonRef = useRef<HTMLButtonElement>(null);
  const wasPicking = useRef(false);
  const [purpose, setPurpose] = useState('');
  const requestPrograms = useOfficeRequestPrograms();
  const [programId, setProgramId] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [openedSemesterId] = useState(semester?.id ?? null);

  const occupancy = useOccupancy(room.id, semester?.id ?? null);

  // The picker cannot hand focus back while this form is still inert, so do it once the form is active again.
  useEffect(() => {
    if (wasPicking.current && !isPicking) scheduleButtonRef.current?.focus();
    wasPicking.current = isPicking;
  }, [isPicking]);

  const conflicts = choice ? windowConflicts(choiceWindow(choice), occupancy.blocks) : [];
  const borrowingClosed = occupancy.borrowingClosed;
  const choiceValid = choice !== null && occupancy.status === 'ready' && borrowingClosed === null && fitsSchedule(choice, occupancy.blocks);
  const purposeMissing = purpose.trim() === '';
  // Keep the user's target explicit when assignments change while this form is open.
  const selectedProgramAllowed = requestPrograms.programs.some(program => String(program.id) === programId);
  const effectiveProgramId = selectedProgramAllowed ? programId : '';
  const programMissing = requestPrograms.programRequired && effectiveProgramId === '';
  const canSubmit = semester !== null && choiceValid && !purposeMissing && !programMissing && requestPrograms.blocker === null && !isSubmitting;
  const submitHint = requestPrograms.blocker ?? (semester === null
    ? 'There is no active semester to request a room for.'
    : borrowingClosed !== null
      ? borrowingClosed
    : choice === null
      ? 'Choose a schedule to continue.'
      : occupancy.status === 'loading' || occupancy.status === 'idle'
        ? 'Waiting for the room’s availability.'
        : occupancy.status === 'error' || occupancy.status === 'stale'
          ? 'Availability must load successfully before you can submit.'
          : !choiceValid
            ? 'The chosen time is no longer free. Change the schedule.'
            : purposeMissing
              ? 'Enter a purpose to continue.'
              : programMissing
                ? 'Choose the program this room is for.'
                : null);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit || semester === null || choice === null) return;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const result = await submitRoomRequest({
        room_id: room.id,
        semester_id: semester.id,
        expected_active_semester_id: semester.id,
        ...(effectiveProgramId !== '' ? { program_id: Number(effectiveProgramId) } : {}),
        purpose: purpose.trim(),
        windows: [choiceWindow(choice)],
      });
      onSubmitted(result);
    } catch (error) {
      const message = apiErrorMessage(error, 'The room request could not be submitted.');
      setSubmitError(message);
      toast.error('Request Failed', message);
      // The room may have been booked meanwhile; refresh availability, keeping the entered values.
      occupancy.retry();
    } finally {
      setIsSubmitting(false);
    }
  };

  const ownerCode = room.department?.department_code ?? 'the owning department';
  const durationChoices = REQUEST_DURATIONS.map((option) => option.label).join(' or ');

  const reviewerOwner = room.department ? `${room.department.department_code}’s` : 'The owning department’s';

  // One visual state for the chosen time, so availability is read from the card itself.
  const timeState: TimeState | null = choice === null
    ? null
    : occupancy.status === 'loading' || occupancy.status === 'idle'
      ? 'checking'
      : occupancy.status === 'error' || occupancy.status === 'stale'
        ? 'unconfirmed'
        : borrowingClosed !== null
          ? 'closed'
          : choiceValid ? 'free' : 'conflict';

  return (
    <>
      <Modal
        isOpen
        onClose={onClose}
        inert={isPicking}
        busy={isSubmitting}
        closeOnEscape={!isPicking}
        title="Request Room"
        description={`Borrow a lecture room from ${ownerCode} for weekly classes.`}
        icon={<DoorOpen size={18} />}
        size="form"
        footer={
          <div className="flex w-full flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <p
              id={`${ids}-hint`}
              className={`flex min-w-0 items-start gap-1.5 text-xs leading-5 ${canSubmit ? 'font-semibold text-emerald-800' : 'font-medium text-slate-500'}`}
              aria-live="polite"
            >
              {canSubmit && choice ? (
                <>
                  <CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0">
                    Ready. <strong>{ownerCode}</strong> will review {room.room_code}, {choice.day.slice(0, 3)} {formatTime12h(choice.start)} – {formatTime12h(choiceEnd(choice))}.
                  </span>
                </>
              ) : isSubmitting ? (
                <span>Sending your request to {ownerCode}…</span>
              ) : submitHint && (
                <span>{submitHint}</span>
              )}
            </p>
            <div className="grid shrink-0 grid-cols-2 gap-2 sm:flex">
              <button type="button" onClick={onClose} disabled={isSubmitting} className={secondaryButton}>Cancel</button>
              <button
                type="submit"
                form={`${ids}-form`}
                disabled={!canSubmit}
                aria-describedby={submitHint ? `${ids}-hint` : undefined}
                className={`${primaryButton} min-w-[9.5rem]`}
              >
                {isSubmitting ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                {isSubmitting ? 'Sending…' : 'Send Request'}
              </button>
            </div>
          </div>
        }
      >
        <form id={`${ids}-form`} onSubmit={(event) => void submit(event)} className="space-y-5 p-4 font-sans sm:p-5" noValidate>
          <section aria-labelledby={`${ids}-room-title`}>
            <h3 id={`${ids}-room-title`} className="sr-only">Room</h3>
            <dl className="grid grid-cols-1 divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 bg-white sm:grid-cols-[1fr_1.25fr_1fr] sm:divide-x sm:divide-y-0">
              <div className="min-w-0 px-3 py-2.5">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Selected room</dt>
                <dd className="mt-0.5 min-w-0">
                  <span className="block truncate font-mono text-sm font-bold text-[#4e0a10]">{room.room_code}</span>
                  <span className="block truncate text-xs text-slate-500">{room.building || 'No building assigned'}</span>
                </dd>
              </div>
              <div className="min-w-0 px-3 py-2.5">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Owning department</dt>
                <dd className="mt-0.5 min-w-0">
                  <span className="block text-sm font-bold text-slate-800">{room.department ? room.department.department_code : 'Not assigned'}</span>
                  {room.department && <span className="block truncate text-xs text-slate-500" title={room.department.department_name}>{room.department.department_name}</span>}
                </dd>
              </div>
              <div className="min-w-0 px-3 py-2.5">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Academic semester</dt>
                <dd className="mt-0.5 text-sm font-bold leading-5 text-slate-800">{formatSemester(semester)}</dd>
              </div>
            </dl>
            {semester !== null && openedSemesterId !== null && semester.id !== openedSemesterId && (
              <div className="mt-2">
                <Notice tone="info" icon={<RefreshCw size={14} />}>
                  The active semester changed while this form was open. Availability was reloaded for {formatSemester(semester)}.
                </Notice>
              </div>
            )}
          </section>

          <section aria-labelledby={`${ids}-time-title`}>
            <SectionTitle
              aside={<span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500"><RefreshCw size={11} aria-hidden="true" /> Repeats weekly</span>}
            >
              <span id={`${ids}-time-title`}>Requested time <span className="text-red-600" aria-hidden="true">*</span></span>
            </SectionTitle>
            {borrowingClosed !== null && (
              <div className="mb-2" role="alert">
                <Notice tone="warning" icon={<AlertTriangle size={14} />}>{borrowingClosed}</Notice>
              </div>
            )}
            {choice === null ? (
              <div className="flex flex-col items-stretch gap-3 rounded-lg border border-dashed border-slate-300 bg-white px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#4e0a10]/[0.06] text-[#4e0a10]" aria-hidden="true">
                    <CalendarClock size={16} />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-800">No schedule selected</p>
                    <p className="text-xs leading-5 text-slate-500">Pick a weekday and start time ({durationChoices}) from {room.room_code}’s timetable.</p>
                  </div>
                </div>
                <button ref={scheduleButtonRef} type="button" onClick={() => setIsPicking(true)} disabled={semester === null || borrowingClosed !== null} className={`${primaryButton} whitespace-nowrap`}>
                  <CalendarClock size={15} /> Choose Schedule
                </button>
              </div>
            ) : (
              <div className={`overflow-hidden rounded-lg border bg-white transition-colors ${timeState ? TIME_CARD_TONE[timeState] : ''}`}>
                <div className="flex flex-col gap-3 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#C9952A]/[0.12] text-[#8a6416]" aria-hidden="true">
                      <CalendarClock size={17} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-slate-800">Every {choice.day}</p>
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-slate-600">
                        <span className="tabular-nums">{formatTime12h(choice.start)} – {formatTime12h(choiceEnd(choice))}</span>
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#C9952A]/30 bg-[#C9952A]/[0.08] px-2 py-0.5 text-[11px] font-bold text-[#8a6416]">
                          <Clock size={11} aria-hidden="true" /> {durationLabel(choice.duration)}
                        </span>
                      </p>
                    </div>
                  </div>
                  <button ref={scheduleButtonRef} type="button" onClick={() => setIsPicking(true)} disabled={borrowingClosed !== null || isSubmitting} className={`${secondaryButton} !h-9 whitespace-nowrap !px-3`}>
                    <CalendarClock size={15} /> Change Schedule
                  </button>
                </div>
                <div role="status" aria-live="polite" className={`border-t px-3.5 py-2 text-xs font-semibold ${timeState ? TIME_STATUS_TONE[timeState] : ''}`}>
                  {timeState === 'checking' && (
                    <p className="flex items-center gap-1.5"><Loader2 size={13} className="animate-spin" aria-hidden="true" /> Checking {room.room_code}’s timetable…</p>
                  )}
                  {timeState === 'unconfirmed' && (
                    <div className="flex items-center justify-between gap-2">
                      <p className="flex items-center gap-1.5"><XCircle size={13} aria-hidden="true" /> Availability could not be confirmed. Retry before sending.</p>
                      <RetryButton onClick={occupancy.retry} />
                    </div>
                  )}
                  {timeState === 'closed' && (
                    <p className="flex items-center gap-1.5"><AlertTriangle size={13} aria-hidden="true" /> Borrowing is closed for this room.</p>
                  )}
                  {timeState === 'conflict' && (
                    <div className="space-y-1">
                      <p className="flex items-center gap-1.5"><XCircle size={13} aria-hidden="true" /> This time is no longer free{conflicts.length > 0 ? ':' : '. Choose another time.'}</p>
                      {conflicts.length > 0 && (
                        <ul className="list-disc space-y-0.5 pl-9 font-medium">
                          {conflicts.map((block, index) => (
                            <li key={`${block.kind}-${block.start_time}-${index}`}>
                              {formatTime12h(block.start_time)} – {formatTime12h(block.end_time)} · {block.label || block.department_code || 'Booked'}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                  {timeState === 'free' && (
                    <p className="flex items-center gap-1.5"><CheckCircle2 size={13} aria-hidden="true" /> {room.room_code} is free at this time.</p>
                  )}
                </div>
              </div>
            )}
          </section>

          {requestPrograms.programs.length > 0 && (
            <section>
              <label htmlFor={`${ids}-program`} className="mb-1.5 block text-xs font-extrabold uppercase tracking-wider text-[#4e0a10]">
                Program {requestPrograms.programRequired && <span className="text-red-600" aria-hidden="true">*</span>}
                <span className="ml-1.5 font-semibold normal-case tracking-normal text-slate-500">Programs with a Program Head send their own requests.</span>
              </label>
              <select
                id={`${ids}-program`}
                value={effectiveProgramId}
                onChange={(event) => setProgramId(event.target.value)}
                required={requestPrograms.programRequired}
                disabled={isSubmitting}
                className={modalControl()}
              >
                <option value="">{requestPrograms.programRequired ? 'Choose a program' : 'Whole department'}</option>
                {requestPrograms.programs.map((program) => (
                  <option key={program.id} value={program.id}>{programLabel(program)}</option>
                ))}
              </select>
            </section>
          )}

          <section>
            <div className="mb-1.5 flex items-baseline justify-between gap-3">
              <label htmlFor={`${ids}-purpose`} className="text-xs font-extrabold uppercase tracking-wider text-[#4e0a10]">
                Purpose <span className="text-red-600" aria-hidden="true">*</span>
                <span className="ml-1.5 font-semibold normal-case tracking-normal text-slate-500">Why do you need this room?</span>
              </label>
              <span className="shrink-0 text-[11px] font-medium tabular-nums text-slate-400" aria-hidden="true">{purpose.length}/1000</span>
            </div>
            <textarea
              id={`${ids}-purpose`}
              value={purpose}
              onChange={(event) => setPurpose(event.target.value)}
              rows={3}
              maxLength={1000}
              required
              aria-required="true"
              aria-describedby={`${ids}-purpose-hint`}
              disabled={isSubmitting}
              placeholder="e.g. IT 1A lecture classes; our lecture rooms are fully booked."
              className={modalTextarea()}
            />
            <p id={`${ids}-purpose-hint`} className="mt-1 text-[11px] text-slate-500">
              {reviewerOwner} Secretary or Director sees this when reviewing.
            </p>
          </section>

          {submitError && (
            <div role="alert">
              <Notice tone="danger" icon={<XCircle size={14} />}>
                <p>{submitError}</p>
                <p className="font-medium">Your entries are kept. Adjust them and send again.</p>
              </Notice>
            </div>
          )}
        </form>
      </Modal>

      {isPicking && (
        <SchedulePickerModal
          roomCode={room.room_code}
          semester={semester}
          occupancy={occupancy}
          initial={choice}
          onCancel={() => setIsPicking(false)}
          onConfirm={(confirmed) => {
            setChoice(confirmed);
            setSubmitError(null);
            setIsPicking(false);
          }}
        />
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Requests list                                                       */
/* ------------------------------------------------------------------ */

const canGiveBack = (request: RoomRequest, departmentId: number | null): boolean =>
  hasStoredCapability('room.request')
  && departmentId !== null
  && request.requesting_department?.id === departmentId
  // Only the program that sent it: its Program Head, or the office for programs without one.
  && request.can_cancel !== false
  && (request.status === 'pending' || request.status === 'approved');

/**
 * The programs the department office may request rooms for: its department's programs without a
 * Program Head. When any program has one, the office must name the program (the backend requires it).
 * Program Heads always request for their own program, so they get no choice.
 */
function useOfficeRequestPrograms(): { programs: Program[]; programRequired: boolean; blocker: string | null } {
  const [loaded, setLoaded] = useState<{ departmentId: number; programs: Program[]; error: boolean } | null>(null);
  const access = useProgramAccess();
  const user = access.user;
  const isOffice = isDepartmentOfficeUser(user);
  const departmentId = user?.department_id ?? null;
  const writable = user?.can_edit_program_ids;
  const allPrograms = loaded?.departmentId === departmentId ? loaded.programs : [];
  const programs = allPrograms.filter(program => officeCanManageProgram(program.id, user));
  const programRequired = isOffice && Array.isArray(writable) && writable.length < (user?.department_program_count ?? allPrograms.length);
  const blocker = access.error ? 'Program permissions could not be loaded. Reopen this form to try again.'
    : !access.ready ? 'Loading program permissions…'
      : !isOffice ? null
        : loaded?.error ? 'Program permissions could not be loaded. Reopen this form to try again.'
      : loaded?.departmentId !== departmentId ? 'Loading program permissions…'
        : programRequired && programs.length === 0 ? 'Every program is managed by its Program Head. Only the Program Heads can send room requests.' : null;

  useEffect(() => {
    if (!isOffice || departmentId === null) return;
    let active = true;
    api.get<Program[]>('/programs')
      .then(({ data }) => {
        if (active) setLoaded({ departmentId, programs: data.filter(program => program.department_id === departmentId), error: false });
      })
      .catch(() => { if (active) setLoaded({ departmentId, programs: [], error: true }); });
    return () => {
      active = false;
    };
  }, [isOffice, departmentId]);

  return { programs, programRequired, blocker };
}

const grantEndMessage = (request: RoomRequest, affected: RoomOccupancySchedule[] | null, destination: 'Room TBA' | 'Online' = 'Room TBA'): string => {
  const roomCode = request.room?.room_code ?? 'the room';
  const outcome = destination === 'Online'
    ? 'temporarily move to Online until a replacement room is assigned'
    : 'move to Room TBA and need a new room';
  if (affected === null) {
    return `Classes held in ${roomCode} under this grant will ${outcome}.`;
  }
  if (affected.length === 0) {
    return `No classes are scheduled in ${roomCode} under this grant, so no class will move to ${destination}.`;
  }
  const names = affected.slice(0, 5)
    .map((schedule) => `${schedule.course?.course_code ?? 'Class'} ${schedule.section?.section_name ?? ''} (${schedule.day.slice(0, 3)} ${formatTime12h(schedule.start_time)})`.replace(/\s+/g, ' '))
    .join(', ');
  return `${affected.length} class meeting${affected.length === 1 ? '' : 's'} will ${outcome}: ${names}${affected.length > 5 ? ', …' : ''}.`;
};

function useGiveBack(onChanged?: (result: RoomRequestMutationResult) => void) {
  const { toast } = useToast();
  const confirm = usePeriodConfirmation();
  const [busyId, setBusyId] = useState<number | null>(null);

  const giveBack = async (request: RoomRequest, affected: RoomOccupancySchedule[] | null = null) => {
    if (busyId !== null) return;
    const roomCode = request.room?.room_code ?? 'the room';
    const isApproved = request.status === 'approved';
    const confirmed = await confirm({
      title: isApproved ? 'Give Back Room' : 'Cancel Request',
      message: isApproved
        ? `Your department will no longer be able to schedule into ${roomCode}. ${grantEndMessage(request, affected)}`
        : `Withdraw your request for ${roomCode}?`,
      eyebrow: 'Room Request',
      confirmLabel: isApproved ? 'Give Back' : 'Cancel Request',
      cancelLabel: 'Keep',
      variant: 'warning',
    });
    if (!confirmed) return;

    setBusyId(request.id);
    try {
      const result = await cancelRoomRequest(request.id);
      toast.success('Room Request', result.message);
      onChanged?.(result);
    } catch (error) {
      toast.error('Action Failed', apiErrorMessage(error, 'The request could not be updated.'));
    } finally {
      setBusyId(null);
    }
  };

  return { giveBack, busyId };
}

const SEMESTER_RANK: Record<string, number> = {
  '1st': 1,
  '2nd': 2,
  Summer: 3,
  summer: 3,
};

const TAB_ICONS: Record<RequestsTab, typeof ArrowUpRight> = {
  sent: ArrowUpRight,
  received: ArrowDownLeft,
  rejected: XCircle,
};

const windowSortKey = (request: RoomRequest): number => {
  const first = request.windows[0];
  if (!first) return Number.MAX_SAFE_INTEGER;
  const dayIndex = FULL_DAY_NAMES.indexOf(first.day as ScheduleDay);
  const rank = dayIndex === -1 ? 99 : dayIndex;
  return rank * 10_000 + toMinutes(first.start_time);
};

const semesterSortKey = (semester: RoomRequest['academic_semester'] | null | undefined): string => {
  if (!semester) return '';
  const rank = SEMESTER_RANK[semester.semester] ?? 9;
  return `${semester.academic_year}-${rank}-${semester.semester}`;
};

export function RequestsModal({
  requests,
  status,
  errorMessage,
  departmentId,
  onRetry,
  onClose,
  onPreview,
  onChanged,
  onHistory,
  onBack,
  controls,
  notice,
  readOnly = false,
  hasPeriods,
  hasSelectedPeriod = true,
}: {
  requests: RoomRequest[];
  status: RequestsLoadStatus;
  errorMessage: string | null;
  departmentId: number | null;
  onRetry: () => void;
  onClose: () => void;
  onPreview: (request: RoomRequest) => void;
  onChanged?: (result: RoomRequestMutationResult) => void;
  onHistory?: () => void;
  onBack?: () => void;
  controls?: ReactNode;
  notice?: ReactNode;
  readOnly?: boolean;
  hasPeriods?: boolean;
  hasSelectedPeriod?: boolean;
}) {
  const { giveBack, busyId } = useGiveBack(onChanged);
  const activeRequests = useMemo(
    () => readOnly ? requests : requests.filter((request) =>
      request.status === 'pending' || request.status === 'approved'
      || (request.status === 'rejected' && request.requesting_department?.id === departmentId),
    ),
    [requests, readOnly, departmentId],
  );
  const sentRequests = useMemo(
    () => activeRequests.filter((request) => request.requesting_department?.id === departmentId),
    [activeRequests, departmentId],
  );
  const receivedRequests = useMemo(
    () => activeRequests.filter((request) => getOwnerId(request) === departmentId),
    [activeRequests, departmentId],
  );
  const rejectedRequests = useMemo(
    () => sentRequests.filter((request) => request.status === 'rejected'),
    [sentRequests],
  );
  const tabs = {
    sent: {
      label: 'Requester',
      description: 'Sends a request',
      requests: sentRequests,
      emptyDescription: 'Your department has no outgoing requests recorded for this semester.',
      historicalEmptyMessage: {
        title: 'No outgoing historical requests',
        description: 'Your department did not submit any room requests in this academic period.',
      },
    },
    received: {
      label: 'Requestee',
      description: 'Receives a request',
      requests: receivedRequests,
      emptyDescription: 'No incoming requests from other departments this semester.',
      historicalEmptyMessage: {
        title: 'No incoming historical requests',
        description: 'No other department requested your rooms in this academic period.',
      },
    },
    rejected: {
      label: 'Rejected',
      description: 'Declined requests from your department',
      requests: rejectedRequests,
      emptyDescription: 'Your department has no declined requests this semester.',
      historicalEmptyMessage: {
        title: 'No rejected requests',
        description: 'Your department has no declined requests in this academic period.',
      },
    },
  };
  const hasTabs = departmentId !== null;
  // Until the user picks a tab, open the one with decisions waiting, even if the list loads after opening.
  const [chosenTab, setTab] = useState<RequestsTab | null>(null);
  const tab: RequestsTab = chosenTab ?? (receivedRequests.some((request) => request.status === 'pending') ? 'received' : 'sent');
  const visibleRequests = hasTabs ? tabs[tab].requests : activeRequests;

  const emptyMessage = readOnly
    ? hasPeriods === false
      ? {
          title: 'No past academic periods',
          description: 'Historical room requests appear here after an academic period concludes.',
        }
      : !hasSelectedPeriod
        ? {
            title: 'Select an academic period',
            description: 'Choose an academic period above to view its historical room requests.',
          }
        : activeRequests.length === 0
          ? {
              title: 'No historical requests',
              description: 'No room requests were recorded for the selected academic period.',
            }
          : tabs[tab].historicalEmptyMessage
    : tab === 'rejected'
      ? {
          title: 'No rejected requests',
          description: tabs.rejected.emptyDescription,
        }
      : {
          title: 'No active requests',
          description: tabs[tab].emptyDescription,
        };

  const columns = useMemo<ColumnDef<RoomRequest>[]>(() => [
    {
      id: 'room',
      accessorFn: (request) => request.room?.room_code ?? '',
      header: 'Room',
      size: 165,
      meta: { headerClassName: 'whitespace-nowrap' },
      cell: ({ row }) => (
        <div className="min-w-0">
          <span className="font-mono text-sm font-bold text-[#4e0a10]">{row.original.room?.room_code ?? 'Room unavailable'}</span>
          <p className="text-[11px] font-semibold text-gray-400">
            {row.original.room?.is_archived ? 'Archived room' : row.original.room?.building || 'No building'}
          </p>
        </div>
      ),
    },
    {
      id: 'department',
      accessorFn: (request) => (tab === 'received' ? request.requesting_department?.code : request.owner_department?.code) ?? '',
      header: tab === 'received' ? 'Requested By' : 'Room Owner',
      size: 135,
      meta: { headerClassName: 'whitespace-nowrap' },
      cell: ({ row, getValue }) => {
        const department = tab === 'received' ? row.original.requesting_department : row.original.owner_department;
        return (
          <span className="inline-block max-w-full truncate font-semibold text-gray-700" title={department?.name ?? undefined}>
            {getValue<string>() || '—'}
          </span>
        );
      },
    },
    {
      id: 'semester',
      accessorFn: (request) => shortSemester(request.academic_semester),
      sortingFn: (left, right) =>
        semesterSortKey(left.original.academic_semester).localeCompare(semesterSortKey(right.original.academic_semester)),
      header: 'Semester',
      size: 125,
      meta: { headerClassName: 'whitespace-nowrap', cellClassName: 'whitespace-nowrap' },
      cell: ({ getValue }) => <span className="whitespace-nowrap text-xs font-semibold text-gray-600">{getValue<string>()}</span>,
    },
    {
      id: 'window',
      accessorFn: (request) => request.windows.map(describeWindowLine).join('; '),
      sortingFn: (left, right) => windowSortKey(left.original) - windowSortKey(right.original),
      header: 'Requested Window',
      size: 270,
      meta: { headerClassName: 'whitespace-nowrap' },
      cell: ({ row }) => (
        <ul className="space-y-1">
          {row.original.windows.length === 0 && <li className="text-xs text-gray-400">Not specified</li>}
          {row.original.windows.map((window, index) => (
            <li key={`${window.day}-${window.start_time}-${index}`} className="whitespace-nowrap text-xs">
              <span className="font-bold text-gray-800">{window.day}</span>{' '}
              <span className="font-semibold text-gray-600">{formatTime12h(window.start_time)} – {formatTime12h(window.end_time)}</span>{' '}
              <span className="text-gray-400">· {formatDuration(windowMinutes(window))}</span>
            </li>
          ))}
        </ul>
      ),
    },
    {
      id: 'status',
      accessorFn: (request) => request.status,
      header: 'Status',
      size: 135,
      meta: { headerClassName: 'whitespace-nowrap', cellClassName: 'whitespace-nowrap' },
      cell: ({ row }) => (
        <div className="flex flex-col items-start gap-1">
          <StatusBadge status={row.original.status} />
          {row.original.owner_changed && row.original.status === 'pending' && (
            <span className="inline-flex rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-inset ring-amber-600/20">
              Room reassigned
            </span>
          )}
        </div>
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      size: readOnly ? 105 : 205,
      enableSorting: false,
      meta: { align: 'right', stopRowClick: true, headerClassName: 'whitespace-nowrap' },
      cell: ({ row }) => {
        const request = row.original;
        const roomCode = request.room?.room_code ?? 'room';
        const isApproved = request.status === 'approved';
        return (
          <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
            <TableActionButton
              label={`View request for ${roomCode}`}
              variant="view"
              onClick={() => onPreview(request)}
              className="!w-auto shrink-0 gap-1.5 px-3 text-xs font-extrabold"
            >
              <Eye size={15} />
              View
            </TableActionButton>
            {!readOnly && canGiveBack(request, departmentId) && (
              <TableActionButton
                label={isApproved ? `Give back ${roomCode}` : `Cancel request for ${roomCode}`}
                variant="remove"
                disabled={busyId !== null}
                onClick={() => void giveBack(request)}
                className="!w-auto shrink-0 gap-1.5 px-3 text-xs font-extrabold"
              >
                <Undo2 size={15} />
                {isApproved ? 'Give Back' : 'Cancel'}
              </TableActionButton>
            )}
          </div>
        );
      },
    },
  ], [onPreview, departmentId, busyId, giveBack, tab, readOnly]);

  const table = useDataTable({ data: visibleRequests, columns, pageSize: false, getRowId: (row) => String(row.id) });

  const tabButtonClass = (active: boolean) =>
    `selection-indicator inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-extrabold transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5A1220]/30 cursor-pointer ${
      active
        ? 'border-[#4e0a10] shadow-sm'
        : 'border-transparent text-gray-600 hover:bg-white/80 hover:text-gray-900'
    }`;

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const offset = event.key === 'ArrowRight' ? 1 : -1;
    const next = REQUEST_TABS[(REQUEST_TABS.indexOf(tab) + offset + REQUEST_TABS.length) % REQUEST_TABS.length];
    setTab(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus();
  };

  const showToolbar = Boolean(controls || hasTabs || onHistory);

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={readOnly ? 'Room Request History' : 'Room Requests'}
      size="wide"
      leading={onBack ? (
        <button
          type="button"
          onClick={onBack}
          className={buttonClass({ variant: 'onDarkMuted', size: 'sm', className: 'shrink-0 gap-1.5' })}
        >
          <ArrowLeft size={15} aria-hidden="true" />
          Back
        </button>
      ) : undefined}
      icon={!onBack ? (readOnly ? <History size={18} /> : <ArrowLeftRight size={18} />) : undefined}
      bodyClassName="space-y-4 p-4 sm:p-5 font-sans"
    >
      {showToolbar && (
        <div className="rounded-xl border border-[#E2D9D0] bg-white px-4 py-3">
          <div className={`flex flex-col gap-3 ${controls && hasTabs ? 'md:flex-row md:items-start md:justify-between' : 'sm:flex-row sm:items-start sm:justify-between'}`}>
            {controls && <div className="min-w-0">{controls}</div>}
            {hasTabs && (
              <div className="min-w-0 max-w-full space-y-1.5">
                <div
                  className="flex w-fit max-w-full flex-wrap items-center gap-1 rounded-xl border border-[#E2D9D0] bg-[#F7F4F0] p-1"
                  role="tablist"
                  aria-label="Room request views"
                  onKeyDown={onTabKeyDown}
                >
                  {REQUEST_TABS.map((value) => {
                    const TabIcon = TAB_ICONS[value];
                    return (
                      <button
                        key={value}
                        type="button"
                        role="tab"
                        data-tab={value}
                        id={`room-requests-tab-${value}`}
                        aria-controls="room-requests-panel"
                        aria-describedby={`room-requests-tab-${value}-description`}
                        aria-selected={tab === value}
                        tabIndex={tab === value ? 0 : -1}
                        onClick={() => setTab(value)}
                        className={tabButtonClass(tab === value)}
                      >
                        <TabIcon size={13} aria-hidden="true" className="shrink-0 opacity-85" />
                        {tabs[value].label}{' '}
                        <span className="selection-indicator-count inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-center text-[10px] font-bold leading-none tabular-nums">
                          {tabs[value].requests.length}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="grid px-0.5 text-sm font-medium leading-5 text-gray-600">
                  {REQUEST_TABS.map((value) => (
                    <p key={value} id={`room-requests-tab-${value}-description`} className={`col-start-1 row-start-1 ${tab === value ? '' : 'invisible'}`}>
                      {tabs[value].description}
                    </p>
                  ))}
                </div>
              </div>
            )}
            {onHistory && (
              <button
                type="button"
                onClick={onHistory}
                className={buttonClass({ variant: 'secondary', size: 'sm', className: 'shrink-0 self-start gap-1.5 whitespace-nowrap sm:ml-auto' })}
              >
                <History size={15} aria-hidden="true" />
                View history
              </button>
            )}
          </div>
        </div>
      )}
      {notice}
      <div id="room-requests-panel" role={hasTabs ? 'tabpanel' : undefined} aria-labelledby={hasTabs ? `room-requests-tab-${tab}` : undefined}>
        {status === 'error' ? (
          <div role="alert">
            <Notice tone="danger" icon={<XCircle size={14} />} action={<RetryButton onClick={onRetry} />}>
              <p>Room requests could not be loaded.</p>
              {errorMessage && <p className="font-medium">{errorMessage}</p>}
            </Notice>
          </div>
        ) : (
          <div className="space-y-3">
            {status === 'stale' && (
              <Notice tone="warning" icon={<AlertTriangle size={14} />} action={<RetryButton onClick={onRetry} />}>
                Requests could not be refreshed. The list below may be out of date.
              </Notice>
            )}
            <DataTable
              table={table}
              isLoading={status === 'loading'}
              loadingRows={4}
              showPagination={false}
              totalLabel="requests"
              ariaLabel={readOnly ? 'Historical room requests' : 'Room requests'}
              onRowClick={onPreview}
              emptyTitle={emptyMessage.title}
              emptyDescription={emptyMessage.description}
              density="compact"
              scrollClassName="overflow-x-auto"
            />
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Request details and review                                          */
/* ------------------------------------------------------------------ */

const remarksHeading: Partial<Record<RoomRequestStatus, string>> = {
  approved: 'Approval remarks',
  rejected: 'Reason for rejection',
  revoked: 'Reason for revoking',
};

const decisionLabel = (decision: RoomRequestDecision): string => {
  if (decision.event === 'room_request_cancelled' && decision.before_status === 'approved') return 'Room given back';
  return ({
    room_request_submitted: 'Request submitted', room_request_approved: 'Room grant approved',
    room_request_rejected: 'Request rejected', room_request_revoked: 'Room grant revoked',
    room_request_cancelled: 'Request cancelled',
  } as Record<string, string>)[decision.event] ?? decision.event.replaceAll('_', ' ');
};

const decisionDate = (value: string): string => Number.isNaN(Date.parse(value)) ? 'Not recorded'
  : new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' }).format(new Date(value));

export function RequestPreviewModal({
  request,
  departmentId,
  onClose,
  onChanged,
  readOnly = false,
}: {
  request: RoomRequest;
  departmentId: number | null;
  onClose: () => void;
  onChanged?: (result: RoomRequestMutationResult) => void;
  readOnly?: boolean;
}) {
  const { toast } = useToast();
  const confirm = usePeriodConfirmation();
  const ids = useId();
  const [remarks, setRemarks] = useState('');
  const [remarksMissing, setRemarksMissing] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const remarksRef = useRef<HTMLTextAreaElement>(null);

  const isPending = request.status === 'pending';
  const isApproved = request.status === 'approved';
  const canReview = !readOnly && hasStoredCapability('room.review_requests') && departmentId !== null && getOwnerId(request) === departmentId;
  const isOwn = !readOnly && canGiveBack(request, departmentId);
  const { giveBack, busyId } = useGiveBack(onChanged);
  const isStale = Boolean(request.owner_changed);
  const isArchived = Boolean(request.room?.is_archived);
  const canApprove = canReview && isPending && !isStale && !isArchived;
  const roomCode = request.room?.room_code ?? 'the room';
  const requester = request.requesting_department?.code ?? 'The department';

  // Match the room/semester timetable the server releases when the grant ends.
  const showsImpact = isApproved && (canReview || isOwn);
  const grantEndDestination = canReview ? 'Online' : 'Room TBA';
  const occupancy = useOccupancy(showsImpact || canApprove ? request.room?.id ?? null : null, request.academic_semester?.id ?? null);
  const affected = showsImpact && occupancy.status === 'ready' ? classesUnderGrant(request, occupancy.schedules) : null;
  const approvalBlocker = occupancy.borrowingClosed ?? (occupancy.status === 'ready'
    ? null : 'Confirm room availability before approving.');

  const run = async (action: () => Promise<RoomRequestMutationResult>) => {
    if (isBusy) return;
    setIsBusy(true);
    try {
      const result = await action();
      toast.success('Room Request', result.message);
      onChanged?.(result);
    } catch (error) {
      toast.error('Action Failed', apiErrorMessage(error, 'The request could not be updated.'));
    } finally {
      setIsBusy(false);
    }
  };

  const requireRemarks = (): boolean => {
    if (remarks.trim() !== '') return true;
    setRemarksMissing(true);
    remarksRef.current?.focus();
    remarksRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    return false;
  };

  const approve = async () => {
    if (approvalBlocker !== null) return;
    const confirmed = await confirm({
      title: 'Approve Room Request',
      message: `${requester} will be able to schedule classes in ${roomCode} during the requested windows for ${formatSemester(request.academic_semester)}.`,
      eyebrow: 'Room Request',
      confirmLabel: 'Approve',
      variant: 'success',
    });
    if (confirmed) await run(() => reviewRoomRequest(request.id, 'approve', remarks.trim()));
  };

  const reject = async () => {
    if (!requireRemarks()) return;
    const confirmed = await confirm({
      title: 'Reject Room Request',
      message: `${requester} will not be able to use ${roomCode} for these windows.`,
      eyebrow: 'Room Request',
      confirmLabel: 'Reject',
      variant: 'danger',
    });
    if (confirmed) await run(() => reviewRoomRequest(request.id, 'reject', remarks.trim()));
  };

  const revoke = async () => {
    if (!requireRemarks()) return;
    const confirmed = await confirm({
      title: 'Revoke Room Grant',
      message: `${requester} will lose access to ${roomCode}. ${grantEndMessage(request, affected, 'Online')}`,
      eyebrow: 'Room Request',
      confirmLabel: 'Revoke',
      variant: 'danger',
    });
    if (confirmed) await run(() => reviewRoomRequest(request.id, 'revoke', remarks.trim()));
  };

  const needsRemarks = canReview && (isPending || isApproved);
  const remarksLabel = isApproved ? 'Reason for revoking' : canApprove ? 'Remarks' : 'Reason for rejecting';
  const remarksHint = isApproved
    ? 'Required to revoke. The borrowing department sees it.'
    : canApprove
      ? 'Optional when approving; required to reject.'
      : 'Required to reject.';

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Room Request"
      description={`${requester} requesting ${roomCode}`}
      size="lg"
      className="!max-w-2xl"
      footer={
        <div className="flex w-full flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButton}>Close</button>
          {isOwn && (
            <button type="button" disabled={isBusy || busyId !== null} onClick={() => void giveBack(request, affected)} className={isApproved ? dangerButton : secondaryButton}>
              <Trash2 size={15} /> {isApproved ? 'Give Back Room' : 'Cancel Request'}
            </button>
          )}
          {canReview && isPending && (
            <button type="button" disabled={isBusy} onClick={() => void reject()} className={dangerButton}>
              <X size={15} /> Reject
            </button>
          )}
          {canApprove && (
            <button type="button" disabled={isBusy || approvalBlocker !== null} title={approvalBlocker ?? undefined} onClick={() => void approve()} className={primaryButton}>
              <Check size={15} /> Approve
            </button>
          )}
          {canReview && isApproved && (
            <button type="button" disabled={isBusy} onClick={() => void revoke()} className={dangerButton}>
              <Undo2 size={15} /> Revoke Grant
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-5 p-5 font-sans">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <StatusBadge status={request.status} />
            <span className="text-xs font-semibold text-gray-400">Sent {formatDate(request.created_at)}</span>
          </div>
          <span className="font-mono text-sm font-bold text-[#4e0a10]">{roomCode}</span>
        </div>

        {canApprove && occupancy.borrowingClosed && (
          <Notice tone="warning" icon={<AlertTriangle size={14} />}>{occupancy.borrowingClosed}</Notice>
        )}
        {canApprove && (occupancy.status === 'error' || occupancy.status === 'stale') && (
          <Notice tone="warning" icon={<AlertTriangle size={14} />} action={<RetryButton onClick={occupancy.retry} />}>
            Room availability could not be confirmed.
          </Notice>
        )}
        {isPending && isStale && (
          <Notice tone="warning" icon={<AlertTriangle size={14} />}>
            {roomCode} was reassigned after this request was sent, so it can no longer be approved.
            {isOwn ? ' Cancel it and send a new request to the room’s current owner.' : ' It can still be rejected.'}
          </Notice>
        )}
        {isPending && isArchived && !isStale && (
          <Notice tone="warning" icon={<AlertTriangle size={14} />}>
            {roomCode} has been archived, so this request can no longer be approved.
          </Notice>
        )}

        <section aria-labelledby={`${ids}-who`}>
          <SectionTitle><span id={`${ids}-who`}>Details</span></SectionTitle>
          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Fact label="Requested by">
              {request.requesting_department?.code ?? 'Not specified'}
              {request.requesting_program ? ` · ${request.requesting_program.code}` : ''}
              <span className="block text-xs font-semibold text-gray-500">{request.requester?.name || 'Actor unavailable'}</span>
            </Fact>
            <Fact label="Room owner">
              {request.owner_department?.code ?? 'Not specified'}
              {request.room?.building && <span className="block text-xs font-semibold text-gray-500">{request.room.building}</span>}
            </Fact>
            <Fact label="Academic semester">{formatSemester(request.academic_semester)}</Fact>
            <Fact label="Room">{roomCode}{isArchived && <span className="ml-1 text-xs font-semibold text-gray-500">(archived)</span>}</Fact>
          </dl>
        </section>

        <section aria-labelledby={`${ids}-windows`}>
          <SectionTitle><span id={`${ids}-windows`}>Requested window{request.windows.length === 1 ? '' : 's'}</span></SectionTitle>
          {request.windows.length === 0 ? (
            <p className="text-sm font-semibold text-gray-500">Not specified</p>
          ) : (
            <ul className="space-y-1.5">
              {request.windows.map((window, index) => (
                <li key={`${window.day}-${window.start_time}-${index}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-100 bg-white px-3 py-2">
                  <span className="flex items-center gap-2 text-sm font-bold text-gray-800">
                    <CalendarClock size={15} className="text-[#C9952A]" />
                    {describeWindowLine(window)}
                  </span>
                  <span className="text-xs font-semibold text-gray-500">{formatDuration(windowMinutes(window))}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby={`${ids}-purpose`}>
          <SectionTitle><span id={`${ids}-purpose`}>Purpose</span></SectionTitle>
          <p className="whitespace-pre-line rounded-lg border border-gray-100 bg-gray-50/70 px-3 py-2.5 text-sm text-gray-700">
            {request.purpose || 'No purpose given.'}
          </p>
        </section>

        {request.decisions?.length ? (
          <section aria-labelledby={`${ids}-decisions`}>
            <SectionTitle><span id={`${ids}-decisions`}>Decision history</span></SectionTitle>
            <ol className="space-y-2">
              {request.decisions.map((decision, index) => (
                <li key={`${decision.event}:${decision.occurred_at}:${index}`} className="rounded-lg border border-gray-100 bg-gray-50/70 px-3 py-2.5 text-sm text-gray-700">
                  <p className="font-bold text-gray-800">{decisionLabel(decision)}</p>
                  <dl className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <Fact label="Actor">{decision.actor?.name || 'Actor unavailable'}</Fact>
                    <Fact label="Date">{decisionDate(decision.occurred_at)}</Fact>
                  </dl>
                  {decision.remarks && <p className="mt-2 whitespace-pre-line">{decision.remarks}</p>}
                </li>
              ))}
            </ol>
          </section>
        ) : (
          <>
            {(request.reviewer || request.reviewed_at) && (
              <section aria-labelledby={`${ids}-review`}>
                <SectionTitle><span id={`${ids}-review`}>{['revoked', 'cancelled'].includes(request.status) ? 'Original review' : 'Review'}</span></SectionTitle>
                <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Fact label="Reviewed by">{request.reviewer?.name || 'Actor unavailable'}</Fact>
                  <Fact label="Reviewed on">{formatDate(request.reviewed_at)}</Fact>
                </dl>
              </section>
            )}
            {request.review_remarks && (
              <section aria-labelledby={`${ids}-review-remarks`}>
                <SectionTitle><span id={`${ids}-review-remarks`}>{remarksHeading[request.status] ?? 'Remarks'}</span></SectionTitle>
                <p className="whitespace-pre-line rounded-lg border border-gray-100 bg-gray-50/70 px-3 py-2.5 text-sm text-gray-700">{request.review_remarks}</p>
                {['revoked', 'cancelled'].includes(request.status) && <p className="mt-1 text-xs text-gray-500">The actor for these remarks was not recorded.</p>}
              </section>
            )}
          </>
        )}

        {showsImpact && (
          <section aria-labelledby={`${ids}-impact`}>
            <SectionTitle><span id={`${ids}-impact`}>{canReview ? 'If you revoke this grant' : 'If you give back this room'}</span></SectionTitle>
            {occupancy.status === 'loading' || occupancy.status === 'idle' ? (
              <Notice tone="muted" icon={<Loader2 size={14} className="animate-spin" />}>Checking which classes use this grant…</Notice>
            ) : occupancy.status === 'error' || occupancy.status === 'stale' ? (
              <Notice tone="warning" icon={<AlertTriangle size={14} />} action={<RetryButton onClick={occupancy.retry} />}>
                <p>The affected classes could not be loaded.</p>
                <p className="font-medium">{grantEndMessage(request, null, grantEndDestination)}</p>
              </Notice>
            ) : affected && affected.length > 0 ? (
              <Notice tone="warning" icon={<AlertTriangle size={14} />}>
                <p>{affected.length} class meeting{affected.length === 1 ? '' : 's'} will {canReview ? 'temporarily move to' : 'move to'} <strong>{grantEndDestination}</strong>{canReview ? ' until a replacement room is assigned.' : ' and need a new room.'} Their schedule status does not change.</p>
                <ul className="list-disc space-y-0.5 pl-4 font-medium">
                  {affected.map((schedule) => (
                    <li key={schedule.id}>
                      {schedule.course?.course_code ?? 'Class'} {schedule.section?.section_name ?? ''} · {schedule.day}, {formatTime12h(schedule.start_time)} – {formatTime12h(schedule.end_time)}
                    </li>
                  ))}
                </ul>
              </Notice>
            ) : (
              <Notice tone="info" icon={<CheckCircle2 size={14} />}>
                {grantEndMessage(request, [], grantEndDestination)}
              </Notice>
            )}
          </section>
        )}

        {needsRemarks && (
          <section aria-labelledby={`${ids}-remarks-title`}>
            <SectionTitle><span id={`${ids}-remarks-title`}>Your decision</span></SectionTitle>
            <label htmlFor={`${ids}-remarks`} className={labelClass}>
              {remarksLabel} {!canApprove && <span className="text-red-600" aria-hidden="true">*</span>}
            </label>
            <textarea
              id={`${ids}-remarks`}
              ref={remarksRef}
              value={remarks}
              onChange={(event) => {
                setRemarks(event.target.value);
                if (event.target.value.trim() !== '') setRemarksMissing(false);
              }}
              rows={3}
              maxLength={1000}
              aria-invalid={remarksMissing}
              aria-describedby={`${ids}-remarks-hint`}
              placeholder={isPending ? 'e.g. The room is reserved for our own classes on Mondays.' : 'Why is this grant being revoked?'}
              className={`${fieldClass} ${remarksMissing ? '!border-red-400' : ''}`}
            />
            <p id={`${ids}-remarks-hint`} className={`mt-1 text-xs font-semibold ${remarksMissing ? 'text-red-600' : 'text-gray-400'}`}>
              {remarksMissing ? `Enter a reason to ${isPending ? 'reject this request' : 'revoke this grant'}.` : remarksHint}
            </p>
          </section>
        )}
      </div>
    </Modal>
  );
}
