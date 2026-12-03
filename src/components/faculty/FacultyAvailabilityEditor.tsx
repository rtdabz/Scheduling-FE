import { useEffect, useId, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import Modal from '../ui/Modal';
import { ModalButton, ModalNotice } from '../ui/ModalForm';
import { modalBody, modalError } from '../ui/modalStyles';
import api from '../../lib/api';
import { apiErrorMessage, apiErrorStatus, apiFieldErrors } from '../../lib/apiError';
import { summarizeWeek } from '../../lib/availabilityWindows';
import { FULL_DAY_NAMES, formatTime12h } from '../../lib/timeGrid';
import AvailabilityTimePicker from './AvailabilityTimePicker';
import type { AvailabilityResponse, AvailabilityWindow } from './facultyAvailability';

interface FacultyAvailabilityEditorProps {
  facultyId: number;
  facultyName: string;
  availability: AvailabilityResponse;
  onClose: () => void;
  onLatest: (availability: AvailabilityResponse) => void;
  onSaved: (availability: AvailabilityResponse) => void;
}

interface DraftWindow {
  key: string;
  dayIndex: number;
  startTime: string;
  endTime: string;
}

const inputTime = (time: string): string => time.length === 8 && time.endsWith(':00') ? time.slice(0, 5) : time;

const toDraft = (windows: AvailabilityWindow[]): DraftWindow[] =>
  windows.map((window, index) => ({
    key: `saved-${window.id ?? index}`,
    dayIndex: window.day_index,
    startTime: inputTime(window.start_time),
    endTime: inputTime(window.end_time),
  }));

const slotKey = ({ dayIndex, startTime, endTime }: DraftWindow) => `${dayIndex}|${inputTime(startTime)}|${inputTime(endTime)}`;

const overlaps = (a: DraftWindow, b: DraftWindow): boolean =>
  a.dayIndex === b.dayIndex && a.startTime < b.endTime && a.endTime > b.startTime;

export default function FacultyAvailabilityEditor({
  facultyId,
  facultyName,
  availability,
  onClose,
  onLatest,
  onSaved,
}: FacultyAvailabilityEditorProps) {
  const [base, setBase] = useState(availability);
  const [drafts, setDrafts] = useState<DraftWindow[]>(() => toDraft(availability.availabilities));
  const nextKey = useRef(0);
  const fieldId = useId();
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [latest, setLatest] = useState<AvailabilityResponse | null>(null);
  const [saveError, setSaveError] = useState('');
  const [serverRowErrors, setServerRowErrors] = useState<Record<string, string[]>>({});

  useEffect(() => {
    if (focusKey) document.getElementById(`${fieldId}-${focusKey}-start`)?.focus();
  }, [fieldId, focusKey]);

  const { employment_type: employmentType, standard_availabilities: standardWindows = [] } = base;
  const openingShort = inputTime(base.opening_time);
  const closingShort = inputTime(base.closing_time);
  const maxWindows = base.max_windows ?? 35;
  const atLimit = drafts.length >= maxWindows;

  const defaultsFor = (dayIndex: number) =>
    standardWindows
      .filter(window => window.day_index === dayIndex)
      .map(window => ({ start: inputTime(window.start_time), end: inputTime(window.end_time) }))
      .sort((a, b) => a.start.localeCompare(b.start));

  /** Find the first available stretch outside both the default and current draft. */
  const freeGap = (dayIndex: number): { start: string; end: string } | null => {
    const occupied = [
      ...defaultsFor(dayIndex),
      ...drafts.filter(draft => draft.dayIndex === dayIndex && draft.startTime && draft.startTime < draft.endTime)
        .map(draft => ({ start: draft.startTime, end: draft.endTime })),
    ].sort((a, b) => a.start.localeCompare(b.start));
    let cursor = openingShort;
    for (const window of occupied) {
      if (cursor >= closingShort) return null;
      if (window.start > cursor) return { start: cursor, end: window.start < closingShort ? window.start : closingShort };
      if (window.end > cursor) cursor = window.end;
    }
    return cursor < closingShort ? { start: cursor, end: closingShort } : null;
  };

  const rowErrors = (() => {
    const errors: Record<string, string> = {};

    drafts.forEach((draft, index) => {
      if (!draft.startTime || !draft.endTime) {
        errors[draft.key] = 'Both a start and an end time are required.';
        return;
      }
      if (draft.startTime >= draft.endTime) {
        errors[draft.key] = 'The window must end after it starts.';
        return;
      }
      if (draft.startTime < openingShort || draft.endTime > closingShort) {
        errors[draft.key] =
          `Must fall inside operating hours (${formatTime12h(openingShort)} - ${formatTime12h(closingShort)}).`;
        return;
      }
      const coveredByDefault = defaultsFor(draft.dayIndex).find(
        window => draft.startTime < window.end && draft.endTime > window.start
      );
      if (coveredByDefault) {
        errors[draft.key] =
          `Overlaps the default hours (${formatTime12h(coveredByDefault.start)} - ${formatTime12h(coveredByDefault.end)}). Add only hours outside the default.`;
        return;
      }
      const clash = drafts.find((other, otherIndex) => otherIndex !== index && overlaps(draft, other));
      if (clash) {
        errors[draft.key] = `Overlaps another ${FULL_DAY_NAMES[draft.dayIndex] ?? 'same-day'} window.`;
      }
    });

    return errors;
  })();

  const baseKeys = new Set(toDraft(base.availabilities).map(slotKey));
  const draftKeys = new Set(drafts.map(slotKey));
  const hasChanges = drafts.length !== base.availabilities.length || drafts.some(draft => !baseKeys.has(slotKey(draft)));
  const hasErrors = drafts.length > maxWindows || Object.keys(rowErrors).length > 0;

  const clearSaveErrors = () => {
    setSaveError('');
    setServerRowErrors({});
  };

  const addWindow = (dayIndex: number) => {
    const gap = freeGap(dayIndex);
    if (!gap || atLimit || isSaving) return;
    const key = `draft-${nextKey.current++}`;
    clearSaveErrors();
    setDrafts(prev => [
      ...prev,
      { key, dayIndex, startTime: gap.start, endTime: gap.end },
    ]);
    setFocusKey(key);
  };

  const employmentLabel = employmentType === 'part-time' ? 'part-time' : 'full-time';

  const updateDraft = (key: string, patch: Partial<DraftWindow>) => {
    clearSaveErrors();
    setDrafts(prev => prev.map(draft => (draft.key === key ? { ...draft, ...patch } : draft)));
  };

  const removeDraft = (key: string) => {
    clearSaveErrors();
    setDrafts(prev => prev.filter(draft => draft.key !== key));
  };

  const reviewLatest = () => {
    if (!latest) return;
    // Replay the draft's additions and removals against the latest saved week.
    const latestDraft = toDraft(latest.availabilities);
    const latestKeys = new Set(latestDraft.map(slotKey));
    setDrafts([
      ...latestDraft.filter(row => !baseKeys.has(slotKey(row)) || draftKeys.has(slotKey(row))),
      ...drafts.filter(row => !baseKeys.has(slotKey(row)) && !latestKeys.has(slotKey(row)))
        .map(row => ({ ...row, key: `draft-${nextKey.current++}` })),
    ]);
    setBase(latest);
    setLatest(null);
    clearSaveErrors();
  };

  const handleSave = async () => {
    if (hasErrors || !hasChanges || isSaving || latest) return;

    clearSaveErrors();
    setIsSaving(true);
    try {
      const res = await api.put<AvailabilityResponse>(
        `/faculties/${facultyId}/availabilities`,
        {
          expected_revision: base.availability_revision,
          availabilities: drafts.map(draft => ({
            day_index: draft.dayIndex,
            start_time: draft.startTime,
            end_time: draft.endTime,
          })),
        }
      );
      onSaved({ ...base, ...res.data });
      onClose();
    } catch (err) {
      const current = (err as { response?: { data?: { current_availability?: AvailabilityResponse } } })?.response?.data?.current_availability;
      if (apiErrorStatus(err) === 409 && current) {
        setLatest(current);
        onLatest(current);
        return;
      }

      const fields = apiFieldErrors(err);
      const mapped: Record<string, string[]> = {};
      for (const [field, message] of Object.entries(fields)) {
        const index = /^availabilities\.(\d+)\./.exec(field)?.[1];
        const row = index === undefined ? undefined : drafts[Number(index)];
        if (row) (mapped[row.key] ??= []).push(message);
      }
      setServerRowErrors(mapped);
      setSaveError(fields.availabilities ?? (Object.keys(mapped).length > 0
        ? 'Review the highlighted windows and try again.'
        : apiErrorMessage(err, 'Failed to save the availability windows.')));
    } finally {
      setIsSaving(false);
    }
  };

  const byDay = FULL_DAY_NAMES.map((label, dayIndex) => ({
    label,
    dayIndex,
    gap: freeGap(dayIndex),
    rows: drafts
      .filter(draft => draft.dayIndex === dayIndex)
      .sort((a, b) => a.startTime.localeCompare(b.startTime)),
  }));

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Teaching Availability"
      description={`${facultyName} · ${employmentType === 'part-time' ? 'Part-time' : 'Full-time'}`}
      size="form"
      closeOnOverlayClick={false}
      busy={isSaving}
      footerClassName="!justify-between"
      footer={<>
        <ModalButton variant="ghost" onClick={() => {
          clearSaveErrors();
          setDrafts([]);
        }} disabled={drafts.length === 0 || isSaving}>Remove added windows</ModalButton>
        <div className="flex gap-2.5">
          <ModalButton onClick={onClose} disabled={isSaving}>Cancel</ModalButton>
          <ModalButton variant="primary" onClick={handleSave} loading={isSaving} disabled={hasErrors || !hasChanges || Boolean(latest)}>Save Availability</ModalButton>
        </div>
      </>}
    >
      <fieldset disabled={isSaving} className={`${modalBody} min-w-0`}>
          <ModalNotice tone="warning">
            The default {employmentLabel} hours apply automatically. Add a window to extend them,
            for example a morning block for a part-time instructor. Classes must fit inside the
            default hours or an added window.
          </ModalNotice>
          {latest && (
            <ModalNotice tone="warning" role="alert">
              <p className="font-bold">Availability changed while you were editing.</p>
              <p>Latest added windows: {summarizeWeek(latest.availabilities) || 'None'}</p>
              <ModalButton className="mt-2" onClick={reviewLatest}>Review merged windows</ModalButton>
            </ModalNotice>
          )}
          {saveError && <ModalNotice tone="error" role="alert">{saveError}</ModalNotice>}
          {atLimit && (
            <p role="status" className="text-xs text-slate-600">
              You can save up to {maxWindows} added windows. Remove a window to make space.
            </p>
          )}

          {byDay.map(day => (
            <section key={day.dayIndex} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-4 py-2">
                <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-600">{day.label}</h3>
                <button
                  type="button"
                  onClick={() => addWindow(day.dayIndex)}
                  disabled={atLimit || !day.gap}
                  title={!day.gap ? 'The default hours and added windows already cover the operating day.' : undefined}
                  className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-bold text-[#4e0a10] transition-colors hover:bg-[#4e0a10]/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C9952A] cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Plus size={13} />
                  Add window
                </button>
              </div>

              <p className="px-4 py-2 text-xs text-slate-500">
                {defaultsFor(day.dayIndex).length === 0
                  ? 'Default: not available'
                  : `Default: ${defaultsFor(day.dayIndex).map(window => `${formatTime12h(window.start)} – ${formatTime12h(window.end)}`).join(', ')}`}
              </p>
              {day.rows.length > 0 && (
                <div className="divide-y divide-slate-100 border-t border-slate-100">
                  {day.rows.map((row, index) => {
                    const position = day.rows.length > 1 ? ` ${index + 1}` : '';
                    const errors = [...new Set([rowErrors[row.key], ...(serverRowErrors[row.key] ?? [])].filter(Boolean))];
                    const prefix = `${fieldId}-${row.key}`;
                    return (
                      <div key={row.key} className="px-4 py-2.5">
                        <AvailabilityTimePicker
                          id={prefix}
                          day={day.label}
                          position={position}
                          startTime={row.startTime}
                          endTime={row.endTime}
                          openingTime={openingShort}
                          closingTime={closingShort}
                          errorId={errors.length ? `${prefix}-errors` : undefined}
                          onChange={(edge, time) => updateDraft(row.key, edge === 'start' ? { startTime: time } : { endTime: time })}
                          onRemove={() => removeDraft(row.key)}
                        />
                        {errors.length > 0 && (
                          <ul id={`${prefix}-errors`} className={modalError}>
                            {errors.map(error => <li key={error}>{error}</li>)}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          ))}
      </fieldset>
    </Modal>
  );
}
