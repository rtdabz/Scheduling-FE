import { useEffect, useState } from 'react';
import { CalendarClock, Pencil } from 'lucide-react';
import api from '../../lib/api';
import { apiErrorMessage } from '../../lib/apiError';
import { FULL_DAY_NAMES, formatTime12h } from '../../lib/timeGrid';
import { summarizeWeek } from '../../lib/availabilityWindows';
import { publishSavedInstructorAvailability } from '../../lib/instructorAvailabilitySync';
import FacultyAvailabilityEditor from './FacultyAvailabilityEditor';
import { ModalNotice } from '../ui/ModalForm';
import Skeleton from '../ui/Skeleton';
import type { AvailabilityResponse } from './facultyAvailability';

const AVAILABILITY_LOAD_TIMEOUT_MS = 15_000;

interface FacultyAvailabilityPanelProps {
  facultyId: number;
  facultyName: string;
  employmentType: 'full-time' | 'part-time';
  canEdit?: boolean;
  onNotify?: (kind: 'success' | 'error', title: string, message: string) => void;
}

export default function FacultyAvailabilityPanel({
  facultyId,
  facultyName,
  employmentType,
  canEdit = false,
  onNotify,
}: FacultyAvailabilityPanelProps) {
  const [availability, setAvailability] = useState<AvailabilityResponse | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [isEditorOpen, setIsEditorOpen] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
      setLoadError('Loading availability is taking longer than expected. Try again.');
    }, AVAILABILITY_LOAD_TIMEOUT_MS);

    const load = async () => {
      try {
        const res = await api.get<AvailabilityResponse>(`/faculties/${facultyId}/availabilities`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setAvailability(res.data);
      } catch (err) {
        if (!controller.signal.aborted) setLoadError(apiErrorMessage(err, 'Failed to load availability windows.'));
      } finally {
        window.clearTimeout(timeout);
      }
    };

    void load();

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [facultyId, loadAttempt]);

  const windows = availability?.availabilities ?? [];
  const standardWindows = availability?.standard_availabilities ?? [];
  const existingConflicts = availability?.existing_conflicts ?? [];
  const currentEmployment = availability?.employment_type ?? employmentType;

  const byDay = FULL_DAY_NAMES.map((label, dayIndex) => ({
    label,
    dayIndex,
    rows: windows
      .filter(window => window.day_index === dayIndex)
      .sort((a, b) => a.start_time.localeCompare(b.start_time)),
  }));

  const hasAddedWindows = windows.length > 0;
  const employmentLabel = currentEmployment === 'part-time' ? 'part-time' : 'full-time';

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-gray-600 uppercase tracking-wider font-sans">
          <CalendarClock size={14} className="text-gray-400" />
          <span>Availability</span>
          {currentEmployment === 'part-time' && (
            <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-black tracking-wider text-amber-700">
              Part-time
            </span>
          )}
        </div>
        {canEdit && availability && !loadError && (
          <button
            type="button"
            onClick={() => setIsEditorOpen(true)}
            className="flex items-center gap-1 text-[11px] font-bold text-[#5A1220] hover:text-[#C9952A] transition-colors cursor-pointer"
          >
            <Pencil size={12} />
            {hasAddedWindows ? 'Edit added windows' : 'Add window'}
          </button>
        )}
      </div>

      {loadError ? (
        <ModalNotice tone="error" role="alert">
          <p>{loadError}</p>
          <button type="button" className="mt-2 font-bold underline" onClick={() => {
            setLoadError('');
            setLoadAttempt(attempt => attempt + 1);
          }}>Retry</button>
        </ModalNotice>
      ) : !availability ? (
        <div className="space-y-2 rounded-xl border border-gray-100 bg-white p-3" role="status" aria-busy="true">
          <p className="text-xs font-semibold text-slate-600">Loading availability…</p>
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-3 w-3/4" />
        </div>
      ) : (
        <div className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-100 bg-white font-sans">
          <div className="space-y-0.5 px-3 py-2 text-xs">
            <p className="font-bold text-gray-700">Default {employmentLabel} hours</p>
            <p className="font-semibold text-slate-700">
              {standardWindows.length > 0 ? summarizeWeek(standardWindows) : 'No default hours within operating hours.'}
            </p>
          </div>
          {hasAddedWindows && (
            <p className="bg-slate-50 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Added windows
            </p>
          )}
          {byDay
            .filter(day => day.rows.length > 0)
            .map(day => (
              <div key={day.dayIndex} className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs">
                <span className="font-bold text-gray-600">{day.label}</span>
                <div className="flex flex-wrap justify-end gap-1.5">
                  {day.rows.map((row, index) => (
                    <span
                      key={row.id ?? `${day.dayIndex}-${index}`}
                      className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-semibold text-slate-700"
                    >
                      {formatTime12h(row.start_time)} &ndash; {formatTime12h(row.end_time)}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          <p className="px-3 py-2 text-[11px] text-gray-500">
            Classes must fit inside the default hours or an added window.
          </p>
        </div>
      )}

      {existingConflicts.length > 0 && (
        <ModalNotice tone="warning" role="status">
          <p className="font-bold">Earlier assignment conflicts still need review</p>
          <ul className="mt-1 list-disc pl-4">
            {existingConflicts.map(conflict => (
              <li key={conflict.schedule_id}>
                {[conflict.course_code, conflict.section_name].filter(Boolean).join(' ') || 'Class'} · {conflict.day} {formatTime12h(conflict.start_time)}–{formatTime12h(conflict.end_time)}
              </li>
            ))}
          </ul>
        </ModalNotice>
      )}

      {isEditorOpen && availability && (
        <FacultyAvailabilityEditor
          facultyId={facultyId}
          facultyName={facultyName}
          availability={availability}
          onClose={() => setIsEditorOpen(false)}
          onLatest={setAvailability}
          onSaved={saved => {
            setAvailability(saved);
            const count = saved.availabilities.length;
            publishSavedInstructorAvailability(saved);
            onNotify?.(
              'success',
              'Availability Saved',
              count === 0
                ? `${facultyName} now follows the default ${employmentLabel} hours only.`
                : `${count} added window${count === 1 ? '' : 's'} saved for ${facultyName}, on top of the default hours.`
            );
          }}
        />
      )}
    </div>
  );
}
