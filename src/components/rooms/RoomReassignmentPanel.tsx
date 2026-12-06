import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  DoorOpen,
  FlaskConical,
  Info,
  LoaderCircle,
  MapPin,
  Presentation,
  Search,
} from 'lucide-react';
import Modal from '../ui/Modal';
import ConfirmModal from '../ui/ConfirmModal';
import Skeleton from '../ui/Skeleton';
import { ModalNotice } from '../ui/ModalForm';
import { modalControl, modalLabel } from '../ui/modalStyles';
import SecretaryRoomTransferRequests from './SecretaryRoomTransferRequests';
import RoomReassignmentHistory from './RoomReassignmentHistory';
import RoomReassignmentTimetable from './RoomReassignmentTimetable';
import {
  emptyRoomReassignmentDraft,
  matchesCurrentReassignmentData,
  readRoomReassignmentDraft,
  reassignmentRoomOptions,
  refreshRecommendationRooms,
  requiredReassignmentRoomType,
  writeRoomReassignmentDraft,
  type RoomReassignmentDraft,
} from './roomReassignmentDraft';
import RoomTransferRequests from './RoomTransferRequests';
import UnsuccessfulTransfersModal from './UnsuccessfulTransfersModal';
import api from '../../lib/api';
import {
  buildUnresolvedFailureRecords,
  getRecovery,
  recoveryError,
  recoveryGroupWorkflow,
  roomReassignmentActivity,
  ROOM_TRANSFER_STATUS_LABELS,
  summarizeFailureRecords,
  type FailureRecordSummary,
  type RecoveryData,
  type RecoveryMeeting,
  type RecoveryPlan,
  type RecoveryRoom,
  type RecoveryRow,
  type RecoverySchedule,
  type RoomTransferPlacement,
  type RoomReassignmentActivity,
  type RoomTransferRequest,
} from '../../lib/roomRecovery';
import { getStoredUser, hasStoredCapability } from '../../lib/storedUser';
import { isLiveConnected } from '../../lib/liveSocket';
import { publishLiveTopics } from '../../lib/liveUpdates';
import { useLiveRefresh, useLiveRevision } from '../../hooks/useLiveRefresh';
import { formatTime12h } from '../../lib/timeGrid';
import './RoomReassignmentPanel.css';
import { isDepartmentOfficeRole } from '../../lib/roles';

const MAX_SELECTED_SCHEDULES = 30;
const ROOM_TYPE_FILTERS = [
  { type: 'laboratory', label: 'Laboratory' },
  { type: 'lecture', label: 'Lecture' },
] as const;
type RoomTypeFilter = (typeof ROOM_TYPE_FILTERS)[number]['type'];
const emptyWorkspace = { key: null, edited: false, draft: emptyRoomReassignmentDraft };

const isHistorical = (data: RecoveryData) => data.active_semester_id === undefined
  ? data.semesters.some(term => term.id === data.semester_id && term.is_active != null && !term.is_active)
  : data.semester_id !== data.active_semester_id;

const roomTypeLabel = (type?: string | null) => (type === 'laboratory' ? 'Laboratory' : type === 'field' ? 'Field' : 'Lecture room');
const meetingTime = (row: { day: string; start_time: string; end_time: string }) => `${row.day} ${formatTime12h(row.start_time)}–${formatTime12h(row.end_time)}`;

function replacementRooms(groups: RecoveryPlan['groups']): Map<number, RecoveryRow> {
  const placements = new Map<number, RecoveryRow>();
  for (const group of groups) {
    for (const row of group.after) {
      if (row.room_id !== null && row.mode !== 'online' && group.before.some(before => before.id === row.id && before.room_id !== row.room_id)) {
        placements.set(row.id, row);
      }
    }
  }
  return placements;
}

const RoomTypeIcon = ({ type }: { type?: string | null }) => {
  if (type === 'laboratory') return <FlaskConical size={12} aria-hidden="true" className="shrink-0 text-[#5A1220]" />;
  if (type === 'field') return <MapPin size={12} aria-hidden="true" className="shrink-0 text-slate-500" />;
  return <Presentation size={12} aria-hidden="true" className="shrink-0 text-slate-500" />;
};

function DepartmentRoomForm({ rooms, compatibleRoomIds, room, disabled, checking, onRoomChange, onPreview }: {
  rooms: RecoveryRoom[];
  compatibleRoomIds: ReadonlySet<number>;
  room?: RecoveryRoom;
  disabled: boolean;
  checking: boolean;
  onRoomChange: (roomId: number) => void;
  onPreview: (roomId: number) => void;
}) {
  const isLaboratory = room?.room_type === 'laboratory';
  const noMatch = compatibleRoomIds.size === 0;

  return (
    <form onSubmit={event => {
      event.preventDefault();
      if (!disabled && room) onPreview(room.id);
    }}>
      <label htmlFor="transfer-destination-room" className={modalLabel}>Department room</label>
      <select
        id="transfer-destination-room"
        value={room?.id ?? ''}
        onChange={event => {
          const roomId = Number(event.target.value);
          if (compatibleRoomIds.has(roomId)) onRoomChange(roomId);
        }}
        aria-describedby={noMatch ? 'transfer-no-room-match' : isLaboratory ? 'transfer-laboratory-warning' : undefined}
        required
        disabled={disabled}
        className={modalControl()}
      >
        <option value="" disabled>Select a room</option>
        {rooms.map(option => (
          <option key={option.id} value={option.id} disabled={!compatibleRoomIds.has(option.id)}>
            {room?.id === option.id ? room.room_code : option.room_code} · {roomTypeLabel(option.room_type)}
          </option>
        ))}
      </select>
      {noMatch && (
        <p id="transfer-no-room-match" role="status" className="transfer-meta text-amber-800">
          No room matches all selected schedules. Change the selection or use Find suitable rooms.
        </p>
      )}
      {isLaboratory && (
        <ModalNotice tone="warning" role="alert" className="mt-2">
          <span id="transfer-laboratory-warning">{room.room_code} is for laboratory classes only.</span>
        </ModalNotice>
      )}
      <button type="submit" disabled={disabled || !room} className="transfer-button transfer-button-secondary">
        {checking ? 'Checking room…' : 'Preview transfer'}
      </button>
    </form>
  );
}

interface ScheduleRowProps {
  row: RecoverySchedule;
  proposedPlacement?: RoomTransferPlacement;
  isSelected: boolean;
  isDisabled: boolean;
  restrictedNote: string;
  onToggle: (id: number) => void;
}

const scheduleStatusStyles = {
  pending: { tone: 'bg-sky-50 text-sky-900 ring-sky-200', dot: 'bg-sky-500' },
  placed: { tone: 'bg-emerald-50 text-emerald-900 ring-emerald-200', dot: 'bg-emerald-600' },
  restricted: { tone: 'bg-rose-50 text-rose-900 ring-rose-200', dot: 'bg-rose-500' },
  affected: { tone: 'bg-amber-50 text-amber-900 ring-amber-200', dot: 'bg-[#F5A623]' },
};

function ScheduleSelectionRow({ row, proposedPlacement, isSelected, isDisabled, restrictedNote, onToggle }: ScheduleRowProps) {
  const requiredType = requiredReassignmentRoomType(row);
  const assigned = !row.needs_attention;
  const revisionRequired = !assigned && (row.revision_required ?? !['draft', 'completed', 'revision', 'faculty_assignment', 'reassignment'].includes(row.status));
  const statusText = row.pending_transfer_id
    ? ROOM_TRANSFER_STATUS_LABELS[row.pending_transfer_status ?? 'pending_dean']
    : assigned ? 'Room assigned' : proposedPlacement ? 'Room proposed' : row.attention_reason ?? 'Room needs attention';
  const statusStyle = scheduleStatusStyles[row.pending_transfer_id ? 'pending' : assigned || proposedPlacement ? 'placed'
    : revisionRequired || row.can_reassign === false ? 'restricted' : 'affected'];

  return (
    <tr
      role="row"
      data-selected={isSelected}
      data-disabled={isDisabled}
      onClick={(event) => {
        if (isDisabled) return;
        const target = event.target as HTMLElement;
        if (target.closest('input, label, button, a')) return;
        onToggle(row.id);
      }}
      className={assigned ? undefined : isDisabled ? 'transfer-row-disabled' : 'transfer-row-interactive'}
    >
      <td role="cell" className="transfer-select-cell">
        <label className="transfer-checkbox-target">
          <input
            aria-label={`Select ${row.course} ${row.section}, ${meetingTime(row)}`}
            type="checkbox"
            disabled={isDisabled}
            checked={isSelected}
            onChange={() => onToggle(row.id)}
          />
        </label>
      </td>
      <td role="cell" className="transfer-class-cell">
        <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
          <p className="transfer-course text-slate-900">{row.course}</p>
          <p className="text-xs font-medium text-slate-600">{row.section}</p>
        </div>
        <p className="transfer-meta inline-flex items-center gap-1 text-slate-500">
          <RoomTypeIcon type={requiredType} />
          <span>{roomTypeLabel(requiredType)}</span>
        </p>
      </td>
      <td role="cell" className="transfer-room-cell">
        <p className="transfer-room-name text-slate-800">{row.room}</p>
        <p className="transfer-meta transfer-meeting-time tabular-nums text-slate-600">{meetingTime(row)}</p>
        {proposedPlacement && (
          <div role="group" aria-label="Proposed room and time" className="transfer-replacement mt-1.5">
            <p className="flex flex-wrap items-baseline gap-x-1.5">
              <span className="text-[11px] font-semibold text-slate-600">Proposed room</span>
              <strong className="transfer-room-name min-w-0 break-words text-[#5A1220]">{proposedPlacement.room}</strong>
            </p>
            <p className="transfer-meta tabular-nums">{meetingTime(proposedPlacement)}</p>
          </div>
        )}
      </td>
      <td role="cell" className="transfer-status-cell">
        <span className={`transfer-notice inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${statusStyle.tone}`}>
          <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusStyle.dot}`} />
          <span>{statusText}</span>
        </span>
        {!assigned && row.can_reassign === false && (
          <p className="transfer-meta text-rose-700" title={restrictedNote}>{restrictedNote}</p>
        )}
        {row.temporarily_online && (
          <p className="transfer-meta">Meets online until a replacement room is assigned</p>
        )}
        {revisionRequired && (
          <p className="transfer-meta text-rose-700">Revision required</p>
        )}
      </td>
    </tr>
  );
}

function SuggestionGroupCard({
  group,
  selected,
  disabled,
  rooms,
  meeting,
  roomName,
  onToggle,
}: {
  group: RecoveryPlan['groups'][number];
  selected: boolean;
  disabled: boolean;
  rooms: RecoveryRoom[];
  meeting: (id: number) => RecoveryMeeting | undefined;
  roomName: (id: number | null, fallback?: string) => string;
  onToggle: (key: string) => void;
}) {
  const workflow = recoveryGroupWorkflow(group);
  const groupLabel = [...new Set(group.after.map(row => {
    const label = meeting(row.id);
    return label ? `${label.course} ${label.section}` : 'linked meeting';
  }))].join(', ');

  return (
    <div className="transfer-proposal" data-selected={selected}>
      <div className="transfer-proposal-header">
        <label className="transfer-proposal-select">
          <input
            aria-label={`Transfer ${groupLabel}`}
            type="checkbox"
            disabled={disabled}
            checked={selected}
            onChange={() => onToggle(group.key)}
          />
          <span>Transfer this class</span>
        </label>
        <div className="flex items-center gap-2">
          <span className="transfer-proposal-state">{selected ? 'Selected' : 'Not selected'}</span>
        </div>
      </div>

      <p className={`mt-1.5 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold ${
        workflow === 'apply'
          ? 'bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200/80'
          : 'bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-200/80'
      }`}>
        {workflow === 'apply' ? 'Draft schedule · Applies immediately' : 'Submitted schedule · Requires Dean approval'}
      </p>

      <div className="mt-2.5 space-y-2.5">
        {group.after.map(row => {
          const before = group.before.find(item => item.id === row.id);
          if (!before) return null;
          const label = meeting(row.id);
          const sameTime = meetingTime(before) === meetingTime(row);
          const unchanged = sameTime && before.room_id === row.room_id;
          // Classes moved online by a room closure keep their temporary label; planned online sessions stay "Online".
          const location = label?.temporarily_online ? label.room : label?.mode === 'online' ? 'Online' : roomName(before.room_id, label?.room);
          const online = (row.mode ?? label?.mode) === 'online';
          const replacement = rooms.find(room => room.id === row.room_id);
          const capacityText = typeof replacement?.capacity === 'number' ? `Capacity: ${replacement.capacity}` : 'Capacity not recorded';

          return (
            <div key={row.id} className="transfer-proposal-meeting">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <p className="transfer-course text-slate-900">{label ? `${label.course} · ${label.section}` : 'Linked meeting'}</p>
              </div>
              {unchanged ? (
                <p className="transfer-meta text-slate-500">{location} · {meetingTime(row)} · Unchanged linked meeting</p>
              ) : (
                <div className="mt-1.5 space-y-1.5">
                  <p className="transfer-meta text-slate-500">Current: {location} · {meetingTime(before)}</p>
                  <div className="transfer-replacement">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#5A1220]">Replacement</span>
                      <span className="transfer-available">
                        <CheckCircle2 size={13} aria-hidden="true" />
                        <span>Available for this schedule</span>
                      </span>
                    </div>
                    <p className="mt-1 flex items-center gap-1.5 text-[13px] font-semibold text-slate-900">
                      <ArrowRight size={13} aria-hidden="true" className="shrink-0 text-[#5A1220]" />
                      <strong>{online ? 'Online' : roomName(row.room_id)} · {meetingTime(row)}</strong>
                    </p>
                    {!online && (
                      <p className="transfer-meta text-slate-600">
                        {replacement ? roomTypeLabel(replacement.room_type) : 'Room type not recorded'} · {capacityText}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {label?.temporarily_online && !online && (
                      <span className="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                        Returns to face-to-face after final approval
                      </span>
                    )}
                    {sameTime ? (
                      <span className="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                        Day and time unchanged
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-900 ring-1 ring-inset ring-amber-200/80">
                        <CalendarClock size={11} aria-hidden="true" />
                        Day or time adjusted
                      </span>
                    )}
                    {row.day === 'Sunday' && before.day !== 'Sunday' && (
                      <span className="inline-flex items-center rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-900 ring-1 ring-inset ring-amber-300/70">
                        Moves to Sunday. If Sunday classes are off for your department, final approval turns them on.
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function UnresolvedTransfersSummary({
  suggestionsCount,
  summary,
  searchLimitReached,
  hasGroups,
}: {
  suggestionsCount: number;
  summary: FailureRecordSummary;
  searchLimitReached: boolean;
  hasGroups: boolean;
}) {
  return (
    <div className="transfer-unresolved-summary-card" aria-label="Unsuccessful room transfers">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <AlertTriangle size={14} aria-hidden="true" className="shrink-0 text-[#F5A623]" />
          <h5 className="text-xs font-bold tracking-tight text-slate-900">Transfer Summary</h5>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {!hasGroups && (
            <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
              No transfers ready
            </span>
          )}
          {searchLimitReached && (
            <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
              Search limit reached
            </span>
          )}
        </div>
      </div>

      <dl className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        <div className="rounded-md border border-slate-200 bg-slate-50/70 px-2 py-1">
          <dt className="text-[10px] font-semibold leading-tight text-slate-500">
            Unsuccessful
          </dt>
          <dd className="mt-0.5 text-sm font-bold leading-tight tabular-nums text-slate-900">
            {summary.total}
          </dd>
        </div>
        <div className="rounded-md border border-amber-200/80 bg-amber-50/60 px-2 py-1">
          <dt className="text-[10px] font-semibold leading-tight text-amber-900">
            Room availability
          </dt>
          <dd className="mt-0.5 text-sm font-bold leading-tight tabular-nums text-amber-950">
            {summary.roomAvailability}
          </dd>
        </div>
        <div className="rounded-md border border-[#5A1220]/15 bg-[#5A1220]/[0.03] px-2 py-1">
          <dt className="text-[10px] font-semibold leading-tight text-[#5A1220]">
            Scheduling restrictions
          </dt>
          <dd className="mt-0.5 text-sm font-bold leading-tight tabular-nums text-[#5A1220]">
            {summary.schedulingRestrictions}
          </dd>
        </div>
        <div className="rounded-md border border-emerald-200/80 bg-emerald-50/60 px-2 py-1">
          <dt className="text-[10px] font-semibold leading-tight text-emerald-900">
            Room suggestions
          </dt>
          <dd className="mt-0.5 text-sm font-bold leading-tight tabular-nums text-emerald-950">
            {suggestionsCount}
          </dd>
        </div>
      </dl>
    </div>
  );
}

const SKELETON_ROWS = [
  { course: 'w-20', section: 'w-14', type: 'w-20', room: 'w-24', time: 'w-36', status: 'w-32', note: 'w-44' },
  { course: 'w-24', section: 'w-16', type: 'w-24', room: 'w-20', time: 'w-40', status: 'w-28', note: 'w-36' },
  { course: 'w-16', section: 'w-14', type: 'w-20', room: 'w-28', time: 'w-32', status: 'w-36', note: 'w-40' },
  { course: 'w-20', section: 'w-16', type: 'w-24', room: 'w-24', time: 'w-36', status: 'w-32', note: 'w-44' },
  { course: 'w-24', section: 'w-12', type: 'w-20', room: 'w-20', time: 'w-32', status: 'w-28', note: 'w-36' },
] as const;

function RoomReassignmentSkeleton({ showNotificationSkeleton }: { showNotificationSkeleton: boolean }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-busy="true">
      {showNotificationSkeleton && (
        <div
          aria-hidden="true"
          className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2"
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
            <Skeleton className="h-6 w-6 shrink-0 rounded-md" />
            <Skeleton className="h-3.5 w-44 rounded" />
            <Skeleton className="h-5 w-24 rounded-md" />
            <Skeleton className="hidden h-3 w-40 rounded sm:block" />
          </div>
          <Skeleton className="h-8 w-24 shrink-0 rounded-md" />
        </div>
      )}

      <div className="transfer-layout" aria-hidden="true">
        <section className="transfer-schedules">
          <div className="transfer-panel-toolbar">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Skeleton className="h-4 w-20 rounded" />
                <Skeleton className="h-5 w-24 rounded-md" />
                <Skeleton className="hidden h-3 w-24 rounded sm:block" />
              </div>
              <div className="flex items-center gap-1.5">
                <Skeleton className="h-5 w-20 rounded-md" />
                <Skeleton className="h-[26px] w-16 rounded-md" />
                <Skeleton className="h-[26px] w-12 rounded-md" />
              </div>
            </div>
          </div>

          <div className="transfer-table-scroll">
            <table className="transfer-table">
              <thead>
                <tr>
                  <th scope="col"><span className="sr-only">Select</span></th>
                  <th scope="col">Class / section</th>
                  <th scope="col">Room / time</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {SKELETON_ROWS.map((row, index) => (
                  <tr key={index} className="animate-pulse pointer-events-none">
                    <td className="transfer-select-cell">
                      <div className="transfer-checkbox-target">
                        <Skeleton className="h-4 w-4 rounded" />
                      </div>
                    </td>
                    <td className="transfer-class-cell">
                      <div className="flex items-center gap-1.5">
                        <Skeleton className={`h-3.5 ${row.course}`} />
                        <Skeleton className={`h-3 ${row.section}`} />
                      </div>
                      <Skeleton className={`mt-1.5 h-3 ${row.type}`} />
                    </td>
                    <td className="transfer-room-cell">
                      <Skeleton className={`h-3.5 ${row.room}`} />
                      <Skeleton className={`mt-1.5 h-3 ${row.time}`} />
                    </td>
                    <td className="transfer-status-cell">
                      <Skeleton className={`h-5 rounded-md ${row.status}`} />
                      <Skeleton className={`mt-1.5 h-3 ${row.note}`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="transfer-help items-center">
            <Skeleton className="h-3.5 w-3.5 shrink-0 rounded-full" />
            <Skeleton className="h-3 w-3/4 rounded" />
          </div>
        </section>

        <section className="transfer-review">
          <div className="transfer-panel-toolbar">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-4 w-40 rounded" />
              <Skeleton className="h-5 w-24 rounded-md" />
            </div>
            <Skeleton className="mt-1.5 h-3 w-4/5 rounded" />
          </div>

          <div className="transfer-workflow">
            <div className="transfer-finder">
              <Skeleton className="h-3 w-4/5 rounded" />
              <Skeleton className="mt-2.5 h-[38px] w-full rounded-[7px]" />
            </div>

            <div className="transfer-results">
              <div className="transfer-results-scroll space-y-3">
                <div className="transfer-results-subheading">
                  <Skeleton className="h-3 w-40 rounded" />
                </div>
                {[0, 1].map(card => (
                  <div key={card} className="rounded-lg border border-slate-200 bg-white p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Skeleton className="h-4 w-4 rounded" />
                        <Skeleton className="h-3 w-28 rounded" />
                      </div>
                      <Skeleton className="h-3 w-14 rounded" />
                    </div>
                    <Skeleton className="mt-2 h-5 w-44 rounded" />
                    <Skeleton className="mt-2.5 h-3.5 w-32 rounded" />
                    <Skeleton className="mt-1.5 h-3 w-48 rounded" />
                    <div className="mt-2 rounded-md border border-slate-200 border-l-[3px] border-l-[#F5A623]/40 bg-slate-50/70 p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <Skeleton className="h-2.5 w-20 rounded" />
                        <Skeleton className="h-3 w-28 rounded" />
                      </div>
                      <Skeleton className="mt-1.5 h-3.5 w-48 rounded" />
                      <Skeleton className="mt-1.5 h-3 w-36 rounded" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      </div>

      <div role="status" className="mt-2.5 flex shrink-0 items-center justify-center gap-2 text-xs font-medium text-slate-500">
        <LoaderCircle size={14} className="transfer-spinner text-[#5A1220]" aria-hidden="true" />
        <span>Preparing room reassignment workspace…</span>
      </div>
    </div>
  );
}

export default function RoomReassignmentPanel({ semesterId, onTransferred, onPendingCountChange, onActivityChange }: { semesterId?: number; onTransferred?: () => void; onPendingCountChange?: (count: number) => void; onActivityChange?: (activity: Record<string, RoomReassignmentActivity>) => void }) {
  const [params, setParams] = useSearchParams();
  const open = params.has('recovery');
  const [loadedData, setData] = useState<RecoveryData | null>(null);
  const [loadedScope, setLoadedScope] = useState('');
  const [loadedActiveKey, setLoadedActiveKey] = useState('');
  const [workspace, setWorkspace] = useState<{ key: string | null; edited: boolean; draft: RoomReassignmentDraft }>(emptyWorkspace);
  const [roomTypeFilters, setRoomTypeFilters] = useState<RoomTypeFilter[]>([]);
  const currentWorkspace = useEffectEvent(() => workspace);
  const { selected, roomPickerOpen, destinationRoomId, plan, groups } = workspace.draft;
  const [failuresOpen, setFailuresOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [recent, setRecent] = useState<{ scope: string; ids: Set<number> } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [activeSummary, setActiveSummary] = useState<{
    revision: number; count: number; activity: Record<string, RoomReassignmentActivity>;
  } | null>(null);
  const loaded = useRef<{ key: string; at: number; data: RecoveryData } | null>(null);
  const requestVersion = useRef(0);
  const previewInFlight = useRef(false);
  const refreshAfterPreview = useRef(false);
  const modalContent = useRef<HTMLDivElement>(null);
  useLiveRefresh(['rooms', 'schedules', 'approvals', 'courses', 'sections', 'departments', 'users'], topics => {
    // VPAA room edits also invalidate department and schedule lookup caches.
    const roomChange = topics.includes('rooms') && topics.every(topic => ['rooms', 'departments', 'schedules'].includes(topic));
    if (previewInFlight.current && roomChange) {
      refreshAfterPreview.current = true;
    } else {
      ++requestVersion.current;
      setRefresh(value => value + 1);
    }
  });
  const periodRevision = useLiveRevision(['settings', 'academic-period'], true);
  const caseId = Number(params.get('recovery')) || 0;
  const linkedPeriod = Number(params.get('recovery_semester')) || 0;
  const transferId = params.get('room_transfer');
  const user = getStoredUser();
  const userId = user?.id;
  const canUpdate = hasStoredCapability('schedule.update');
  const activeKey = `${userId}|${canUpdate}|${semesterId}|${refresh}|${periodRevision}`;
  const scope = `${userId}|${semesterId}|${periodRevision}|${open}|${caseId}|${linkedPeriod}|${transferId}`;
  const activeScope = useRef(scope);
  const loading = loadedScope !== scope || (loadedData === null && loadedActiveKey !== activeKey);
  const data = loading ? null : loadedData;
  const resultScope = `${userId}|${data?.semester_id}|${caseId}`;
  const term = data?.semesters.find(item => item.id === data.semester_id);
  const incidentTerm = data != null && isHistorical(data);
  const canReassign = canUpdate && data != null && !incidentTerm
    && data.schedules.some(row => row.can_reassign !== false);
  const canEdit = canReassign && loadedActiveKey === activeKey;
  const canSearch = canEdit && !busy && selected.length > 0 && Boolean(data?.semester_id);
  const showRoomPicker = roomPickerOpen && canReassign;
  // Program ownership decides who reassigns: the Program Head for their program, the department
  // office (Secretary or Director) for programs without one. The backend checks every class.
  const isDepartmentOffice = isDepartmentOfficeRole(user?.role);
  const canSubmit = canEdit && (isDepartmentOffice || user?.role === 'program_head');
  const restrictedNote = incidentTerm ? 'Historical semester · view only'
    : isDepartmentOffice ? 'Managed by its Program Head: view only' : "Another program's class: view only";
  const requestsOpen = isDepartmentOffice && open && !!data && (params.has('transfer_requests') || Boolean(transferId && data.transfers?.some(item => item.id === transferId)));
  const linkedScope = `${params.get('recovery')}|${params.get('recovery_semester')}|${params.get('recovery_room')}|${transferId}|${semesterId}`;
  const [previousScope, setPreviousScope] = useState(linkedScope);
  if (previousScope !== linkedScope) {
    setPreviousScope(linkedScope);
    setRoomTypeFilters([]);
    setMessage(''); setFailuresOpen(false);
    if (!open) setHistoryOpen(false);
  }
  useEffect(() => { activeScope.current = scope; }, [scope]);
  useEffect(() => {
    if (activeSummary !== null) onPendingCountChange?.(activeSummary.revision === periodRevision ? activeSummary.count : 0);
  }, [activeSummary, onPendingCountChange, periodRevision]);
  useEffect(() => {
    if (activeSummary !== null) onActivityChange?.(activeSummary.revision === periodRevision ? activeSummary.activity : {});
  }, [activeSummary, onActivityChange, periodRevision]);
  useEffect(() => {
    if (open && (incidentTerm || busy || confirmSubmit || failuresOpen || historyOpen)) return;
    const poll = () => {
      if (!open || (!isLiveConnected() && document.visibilityState === 'visible')) setRefresh(value => value + 1);
    };
    const timer = window.setInterval(poll, 60000);
    return () => window.clearInterval(timer);
  }, [open, incidentTerm, busy, confirmSubmit, failuresOpen, historyOpen]);
  useEffect(() => {
    const controller = new AbortController();
    const versionRef = requestVersion;
    const task = window.setTimeout(() => {
      ++requestVersion.current;
      // Only reuse the prefetched list on open when room changes can invalidate it live.
      const cached = (!open || isLiveConnected()) && loaded.current?.key === activeKey && Date.now() - loaded.current.at < 10000
        ? loaded.current.data : null;
      setConfirmSubmit(false); setFailuresOpen(false); setError('');
      const load = async () => {
        // The API detects the active semester. Only a verified incident can select an older term.
        let data = cached;
        if (!data) {
          ({ data } = await getRecovery(undefined, controller.signal, true));
          if (controller.signal.aborted) return;
          setActiveSummary({ revision: periodRevision, count: data.pending_count ?? data.schedules.filter(row => row.needs_attention).length,
            activity: roomReassignmentActivity(data) });
          loaded.current = { key: activeKey, at: Date.now(), data };
        }
        let incident = open ? data.cases.find(item => item.id === caseId) : undefined;
        if (open && caseId && !incident && linkedPeriod && linkedPeriod !== data.semester_id) {
          const history = await getRecovery(linkedPeriod, controller.signal, true);
          incident = history.data.cases.find(item => item.id === caseId);
          if (incident) data = history.data;
        }
        if (open && transferId && !data.transfers?.some(item => item.id === transferId)) {
          const response = await api.get<{ transfers: RoomTransferRequest[] }>('/room-recovery/transfers', {
            params: { plan_id: transferId }, signal: controller.signal,
          });
          const linkedSemester = response.data.transfers?.find(item => item.id === transferId)?.semester_id;
          if (linkedSemester && linkedSemester !== data.semester_id) {
            ({ data } = await getRecovery(linkedSemester, controller.signal, true));
          }
        }
        if (controller.signal.aborted) return;
        setData(data);
        setLoadedScope(scope);
        setLoadedActiveKey(activeKey);
        const eligible = data.schedules.filter(row => row.needs_attention && !row.pending_transfer_id && row.can_reassign !== false);
        const eligibleIds = new Set(eligible.map(row => row.id));
        const key = open && canUpdate && userId && data.semester_id && !isHistorical(data)
          ? `wicars.room-reassignment.v1.${userId}.${data.semester_id}.${caseId}` : null;
        const current = currentWorkspace();
        const inMemory = current.key === key && current.edited ? current.draft : null;
        const saved = key ? inMemory ?? readRoomReassignmentDraft(key) : null;
        const ids = saved?.selected ?? incident?.schedule_ids ?? [...eligibleIds];
        const selected = ids.filter(id => eligibleIds.has(id)).slice(0, MAX_SELECTED_SCHEDULES);
        const selectedSchedules = eligible.filter(row => selected.includes(row.id));
        const { compatibleRoomIds } = reassignmentRoomOptions(data.rooms, selectedSchedules);
        const destinationRoomId = saved?.destinationRoomId != null && compatibleRoomIds.has(saved.destinationRoomId) ? saved.destinationRoomId : null;
        const savedPlan = saved?.plan;
        const unexpired = savedPlan && Date.parse(savedPlan.expires_at) > Date.now();
        const plan = saved && unexpired && selected.length === saved.selected.length && destinationRoomId === saved.destinationRoomId
          && matchesCurrentReassignmentData(savedPlan, data.rooms, data.schedules) ? refreshRecommendationRooms(savedPlan, data.rooms) : null;
        if (savedPlan && !plan) {
          setError(unexpired ? 'Schedules or rooms changed. Preview your remaining selection again.' : 'Your saved preview expired. Find rooms again for your selected schedules.');
        }
        setWorkspace({ key, edited: saved !== null, draft: {
          selected, roomPickerOpen: saved?.roomPickerOpen === true && selected.length > 0, destinationRoomId, plan,
          groups: plan && saved ? saved.groups.filter(key => plan.groups.some(group => group.key === key)) : [],
        } });
      };
      void load().catch(error => {
        if (controller.signal.aborted) return;
        setData(null);
        setLoadedScope(scope);
        setLoadedActiveKey(activeKey);
        setError(recoveryError(error));
      });
    }, 0);
    return () => { window.clearTimeout(task); controller.abort(); ++versionRef.current; };
  }, [open, caseId, linkedPeriod, scope, activeKey, periodRevision, transferId, canUpdate, userId]);
  useEffect(() => {
    if (open && canEdit && workspace.key && workspace.edited) writeRoomReassignmentDraft(workspace.key, workspace.draft);
  }, [open, canEdit, workspace]);
  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement;
    return () => { if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus(); };
  }, [open]);
  useEffect(() => {
    if (!open || historyOpen) return;
    const previousFocus = document.activeElement;
    const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]');
    const dialog = failuresOpen
      ? document.querySelector<HTMLElement>('.unresolved-transfers-modal')
      : requestsOpen
        ? document.querySelector<HTMLElement>('.submitted-transfers-modal')
        : confirmSubmit
          ? dialogs[dialogs.length - 1]
          : modalContent.current?.closest<HTMLElement>('[role="dialog"]');
    const controls = () => Array.from(dialog?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]') ?? []);
    const timer = window.setTimeout(() => { if (!dialog?.contains(document.activeElement)) controls()[0]?.focus(); }, 0);
    const trapFocus = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const elements = controls();
      const first = elements[0]; const last = elements[elements.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog?.contains(document.activeElement))) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog?.contains(document.activeElement))) {
        event.preventDefault(); first?.focus();
      }
    };
    document.addEventListener('keydown', trapFocus);
    return () => {
      window.clearTimeout(timer); document.removeEventListener('keydown', trapFocus);
      if ((confirmSubmit || requestsOpen || failuresOpen) && previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [open, confirmSubmit, requestsOpen, failuresOpen, historyOpen]);
  const editDraft = (changes: Partial<RoomReassignmentDraft>) => {
    setWorkspace(current => ({ ...current, edited: true, draft: { ...current.draft, ...changes } }));
  };
  const clearPlan = (changes: Partial<RoomReassignmentDraft>) => {
    editDraft({ ...changes, plan: null, groups: [] });
    setConfirmSubmit(false); setFailuresOpen(false); setMessage(''); ++requestVersion.current;
  };
  const selectSchedules = (ids: number[]) => {
    clearPlan({ selected: ids, roomPickerOpen: false, destinationRoomId: null });
  };
  const close = () => {
    if (busy || confirmSubmit || requestsOpen || failuresOpen || historyOpen) return;
    setRecent(null);
    setParams(current => {
      const next = new URLSearchParams(current);
      ['recovery', 'recovery_semester', 'recovery_room', 'room_transfer', 'transfer_requests'].forEach(key => next.delete(key));
      return next;
    }, { replace: true });
  };
  const rememberReassignments = (ids: Iterable<number>) => {
    setRecent(previous => ({ scope: resultScope, ids: new Set([...(previous?.scope === resultScope ? previous.ids : []), ...ids]) }));
  };
  const publishTransferResult = (applied: boolean) => {
    publishLiveTopics(applied ? ['approvals', 'rooms', 'schedules', 'notifications'] : ['approvals', 'rooms', 'notifications']);
    if (applied) onTransferred?.();
  };
  const preview = async (destinationRoomIds: number[] = []) => {
    if (!canSearch || selected.some(id => !data?.schedules.some(row => row.id === id && row.can_reassign !== false))) return;
    const version = ++requestVersion.current;
    previewInFlight.current = true;
    setBusy(true); setError(''); setMessage(''); setFailuresOpen(false);
    editDraft({ plan: null, groups: [] });
    try {
      const { data: found } = await api.post<RecoveryPlan>('/room-recovery/preview', {
        schedule_ids: selected,
        destination_room_ids: destinationRoomIds,
        allow_time_changes: false,
      });
      if (version !== requestVersion.current) return;
      const drafts = canSubmit && destinationRoomIds.length === 0 ? found.groups.filter(group => recoveryGroupWorkflow(group) === 'apply') : [];
      if (!drafts.length) {
        editDraft({ plan: found, groups: found.groups.map(group => group.key) });
        return;
      }

      const { data: result } = await api.post<{ message: string; applied: boolean; remaining_plan_id: string | null }>(
        `/room-recovery/plans/${found.plan_id}/submit`, { group_keys: drafts.map(group => group.key), draft_only: true },
      );
      if (!result.applied) throw new Error('The automatic room assignment could not be confirmed.');
      const placements = replacementRooms(drafts);
      rememberReassignments(placements.keys());
      if (activeScope.current === scope) {
        const appliedIds = new Set(drafts.flatMap(group => group.after.map(row => row.id)));
        const remaining = found.groups.filter(group => recoveryGroupWorkflow(group) === 'approval');
        const hasOtherRooms = found.room_matches?.some(room => !Object.hasOwn(found.room_codes ?? {}, room.id));
        const nextPlan = (result.remaining_plan_id || found.unresolved.length || hasOtherRooms) ? {
          ...found, plan_id: result.remaining_plan_id ?? found.plan_id, groups: result.remaining_plan_id ? remaining : [],
          meetings: found.meetings?.filter(row => !appliedIds.has(row.id)),
        } : null;
        setData(current => current && { ...current, schedules: current.schedules.map(row => {
          const placement = placements.get(row.id);
          return placement ? {
            ...row, room: (placement.room_id !== null ? found.room_codes?.[placement.room_id] : undefined) ?? roomName(placement.room_id),
            mode: 'on-site', temporarily_online: false,
            needs_attention: false, room_status: 'available', attention_reason: null,
          } : row;
        }) });
        editDraft({ selected: selected.filter(id => !appliedIds.has(id)), plan: nextPlan, groups: nextPlan?.groups.map(group => group.key) ?? [] });
        setMessage(result.message);
        refreshAfterPreview.current = true;
      }
      publishTransferResult(result.applied);
    } catch (error) { if (version === requestVersion.current) setError(recoveryError(error)); }
    finally {
      previewInFlight.current = false;
      if (refreshAfterPreview.current) {
        refreshAfterPreview.current = false;
        setRefresh(value => value + 1);
      }
      setBusy(false);
    }
  };
  const submit = async () => {
    if (!plan || busy || !canSubmit || !groups.length) return;
    const version = requestVersion.current;
    setBusy(true); setError('');
    try {
      const { data } = await api.post<{ message: string; applied: boolean }>(`/room-recovery/plans/${plan.plan_id}/submit`, { group_keys: groups });
      if (workspace.key && readRoomReassignmentDraft(workspace.key)?.plan?.plan_id === plan.plan_id) {
        writeRoomReassignmentDraft(workspace.key, null);
      }
      if (version === requestVersion.current) {
        rememberReassignments(replacementRooms(plan.groups.filter(group => groups.includes(group.key))).keys());
        setWorkspace(emptyWorkspace);
        setMessage(data.message); setFailuresOpen(false); setRefresh(v => v + 1);
      }
      publishTransferResult(data.applied);
    } catch (error) { if (version === requestVersion.current) { setError(recoveryError(error)); editDraft({ plan: null, groups: [] }); } }
    finally { setBusy(false); setConfirmSubmit(false); }
  };
  const recommendationRooms = new Map(data?.rooms.map(room => [room.id, room]));
  for (const room of plan?.room_matches ?? []) recommendationRooms.set(room.id, { ...recommendationRooms.get(room.id), ...room });
  const recommendationRoomDetails = [...recommendationRooms.values()];
  const otherRooms = [...new Map(plan?.room_matches?.map(room => [room.id, room])).values()]
    .filter(room => !Object.hasOwn(plan?.room_codes ?? {}, room.id))
    .sort((left, right) => left.room_code.localeCompare(right.room_code, undefined, { numeric: true }));
  const roomName = (id: number | null, fallback?: string) => id === null ? fallback ?? 'Room TBA'
    : plan?.room_codes?.[id] ?? recommendationRooms.get(id)?.room_code ?? fallback ?? 'Room details unavailable';
  const meeting = (id: number) => plan?.meetings?.find(row => row.id === id) ?? data?.schedules.find(row => row.id === id);
  const unresolvedRecords = useMemo(
    () => (
      plan
        ? buildUnresolvedFailureRecords(
            plan.unresolved,
            id => plan.meetings?.find(row => row.id === id) ?? data?.schedules.find(row => row.id === id),
          )
        : []
    ),
    [plan, data],
  );
  const unresolvedSummary = useMemo(
    () => summarizeFailureRecords(unresolvedRecords),
    [unresolvedRecords],
  );
  const affected = data?.schedules.filter(row => row.needs_attention) ?? [];
  const recentIds = recent?.scope === resultScope ? recent.ids : null;
  const matchesRoomTypeFilter = (row: RecoverySchedule) => roomTypeFilters.length === 0
    || roomTypeFilters.some(type => type === requiredReassignmentRoomType(row));
  const tableRows = data?.schedules.filter(row => (row.needs_attention || recentIds?.has(row.id))
    && matchesRoomTypeFilter(row)) ?? [];
  const selectedSchedules = data?.schedules.filter(row => selected.includes(row.id)) ?? [];
  const hiddenSelected = selectedSchedules.filter(row => !matchesRoomTypeFilter(row)).length;
  const { departmentRooms, compatibleRoomIds } = reassignmentRoomOptions(showRoomPicker ? data?.rooms ?? [] : [], selectedSchedules);
  const selectedRoom = departmentRooms.find(room => room.id === destinationRoomId && compatibleRoomIds.has(room.id));
  const destinationRoom = selectedRoom && { ...selectedRoom, room_code: plan?.room_codes?.[selectedRoom.id] ?? selectedRoom.room_code };
  const toggleSchedule = (id: number) => {
    selectSchedules(selected.includes(id) ? selected.filter(item => item !== id) : [...selected, id].slice(0, MAX_SELECTED_SCHEDULES));
  };
  const toggleRoomType = (type: RoomTypeFilter, checked: boolean) => {
    const nextFilters = checked ? [...roomTypeFilters, type] : roomTypeFilters.filter(filter => filter !== type);
    setRoomTypeFilters(nextFilters);
    if (!canEdit || busy) return;

    const kept = selectedSchedules.filter(row => {
      const requiredType = requiredReassignmentRoomType(row);
      return checked ? nextFilters.some(filter => filter === requiredType) : requiredType !== type;
    }).map(row => row.id);
    const matching = checked ? affected.filter(row => requiredReassignmentRoomType(row) === type
      && !row.pending_transfer_id && row.can_reassign !== false).map(row => row.id) : [];
    const nextSelection = [...new Set([...kept, ...matching])].slice(0, MAX_SELECTED_SCHEDULES);
    if (nextSelection.length !== selected.length || nextSelection.some(id => !selected.includes(id))) {
      selectSchedules(nextSelection);
    }
  };
  const clearSelection = () => {
    if (busy) return;
    setRoomTypeFilters([]);
    if (selected.length > 0) selectSchedules([]);
  };
  const toggleRoomPicker = () => {
    const opening = !roomPickerOpen;
    clearPlan({ roomPickerOpen: opening, destinationRoomId: null });
    setError('');
    if (opening) setRefresh(value => value + 1);
  };

  const termName = term?.semester === '2nd' ? 'Second Semester' : term?.semester === '1st' ? 'First Semester' : term?.semester;
  // The server separates immediate draft updates from reassignments requiring Dean approval.
  const chosen = plan?.groups.filter(group => groups.includes(group.key)) ?? [];
  const proposed = new Map<number, RoomTransferPlacement>([...replacementRooms(chosen)].map(([id, row]) => [id, {
    room: roomName(row.room_id), day: row.day, start_time: row.start_time, end_time: row.end_time,
  }]));
  for (const transfer of data?.transfers ?? []) {
    if (transfer.status !== 'pending_dean') continue;
    for (const change of transfer.changes) {
      if (change.mode !== 'online' && change.after.room !== change.before.room) proposed.set(change.schedule_id, change.after);
    }
  }
  const transferMeetings = !plan ? selectedSchedules : chosen.flatMap(group => group.after.filter(row => {
    if (row.room_id !== destinationRoom?.id || row.mode === 'online') return false;
    const before = group.before.find(item => item.id === row.id);
    return before && (before.room_id !== row.room_id || meetingTime(before) !== meetingTime(row) || before.mode !== row.mode);
  }));
  const labelTransferMeeting = (row: Pick<RecoveryMeeting, 'id' | 'day' | 'start_time' | 'end_time'>) => {
    const source = meeting(row.id);
    return {
      id: row.id, day: row.day, start_time: row.start_time, end_time: row.end_time,
      label: source ? `${source.course} ${source.section}` : 'Linked meeting',
    };
  };
  const unresolvedIds = new Set(plan?.unresolved.flatMap(item => item.schedule_ids));
  const previewConflicts = [...new Set(plan?.unresolved.filter(item => item.reason_code?.includes('conflict')).map(item => item.reason))];
  const applyCount = chosen.filter(group => recoveryGroupWorkflow(group) === 'apply').length;
  const approvalCount = chosen.length - applyCount;
  const workflow = applyCount === 0 ? 'approval' : approvalCount === 0 ? 'apply' : 'mixed';
  const actionLabel = { apply: 'Apply changes', approval: 'Submit for approval', mixed: 'Apply and submit for approval' }[workflow];
  const busyLabel = workflow === 'apply' ? 'Applying…' : 'Submitting…';
  const confirmCopy = {
    apply: { title: 'Apply room schedule reassignment', message: 'Are you sure you want to apply this room schedule reassignment? The draft schedule will be updated immediately.', label: 'Apply changes' },
    approval: { title: 'Submit room schedule reassignment', message: 'Are you sure you want to submit this room schedule reassignment for approval?', label: 'Submit request' },
    mixed: { title: 'Apply and submit room schedule reassignments', message: `${applyCount} draft ${applyCount === 1 ? 'class' : 'classes'} will be reassigned immediately. ${approvalCount} submitted ${approvalCount === 1 ? 'class' : 'classes'} will be sent for Dean approval. Continue?`, label: 'Apply and submit' },
  }[workflow];

  return <>
    {!open && error && (
      <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        Unable to check room availability. <button type="button" onClick={() => setRefresh(v => v + 1)} className="font-semibold underline">Retry</button>
      </p>
    )}
    <Modal
      isOpen={open}
      onClose={close}
      title="Reassign Room Schedule"
      description={loading ? 'Loading semester…' : term ? `${incidentTerm ? 'Incident semester' : 'Current semester'}: ${term.academic_year} · ${termName}` : error ? 'Semester details unavailable' : 'No active semester configured'}
      size="full"
      className="room-transfer-modal"
      headerClassName="!items-center border-b border-[#F5A623]/25 bg-[#5A1220] !px-4 !py-2 sm:!px-5 sm:!py-2.5"
      titleClassName="text-[15px] font-bold leading-5 tracking-tight text-white"
      bodyClassName="room-transfer-modal-body flex min-h-0 flex-1 flex-col bg-[#F8FAFC]"
      leading={
        <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#F5A623]/40 bg-white/[0.08] text-[#F5A623]">
          <DoorOpen size={16} />
        </span>
      }
      inert={requestsOpen || failuresOpen || historyOpen}
      closeOnEscape={!busy && !confirmSubmit && !requestsOpen && !failuresOpen}
      closeOnOverlayClick={!busy && !confirmSubmit && !requestsOpen && !failuresOpen}
      showCloseButton={!busy && !confirmSubmit && !requestsOpen && !failuresOpen}
    >
      <div ref={modalContent} data-workflow-guide-scope="room-reassignment" className="room-transfer">
        <button type="button" className="self-end rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold" onClick={() => setHistoryOpen(true)}>View history</button>
        {message && (
          <p role="status" className="transfer-alert transfer-success">
            <CheckCircle2 size={16} aria-hidden="true" />
            <span>{message}</span>
          </p>
        )}
        {error && (
          <div role="alert" className="transfer-alert transfer-error">
            <AlertCircle size={16} aria-hidden="true" />
            <p className="flex-1">{error}</p>
            <button type="button" disabled={busy} onClick={() => setRefresh(v => v + 1)}>Refresh</button>
          </div>
        )}
        {data && isDepartmentOffice && (
          <SecretaryRoomTransferRequests
            requests={data.transfers ?? []}
            isOpen={requestsOpen}
            loading={loading}
            linkedId={transferId}
            onOpen={() => setParams(current => { const next = new URLSearchParams(current); next.delete('room_transfer'); next.set('transfer_requests', 'open'); return next; }, { replace: true })}
            onClose={() => setParams(current => { const next = new URLSearchParams(current); next.delete('room_transfer'); next.delete('transfer_requests'); return next; }, { replace: true })}
          />
        )}
        {loading && <RoomReassignmentSkeleton showNotificationSkeleton={!loadedData} />}
        {data && !loading && !isDepartmentOffice && <RoomTransferRequests transfers={data.transfers ?? []} />}
        {data && !loading && (
          <div className="transfer-layout">
            {destinationRoom ? (
              <section aria-label="Destination room" className="transfer-schedules">
                <div className="transfer-panel-toolbar flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900">{destinationRoom.room_code} timetable</h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="transfer-selection-count tabular-nums">{selected.length} selected</span>
                    <button type="button" className="transfer-toolbar-btn" disabled={busy} onClick={() => editDraft({ destinationRoomId: null })}>
                      Back to schedules
                    </button>
                  </div>
                </div>
                <RoomReassignmentTimetable
                  key={`${data.semester_id}:${destinationRoom.id}`}
                  roomId={destinationRoom.id}
                  roomName={destinationRoom.room_code}
                  semesterId={data.semester_id}
                  transfers={transferMeetings.map(labelTransferMeeting)}
                  blockedTransfers={selectedSchedules.filter(row => unresolvedIds.has(row.id)).map(labelTransferMeeting)}
                  previewConflicts={previewConflicts}
                  previewed={plan !== null}
                />
              </section>
            ) : <section aria-label="Schedules" className="transfer-schedules">
              <div className="transfer-panel-toolbar">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold tracking-tight text-slate-900">Schedules</h3>
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-600">
                      {affected.length > 0 ? `${affected.length} need a room` : data.semester_id ? 'All assigned' : 'No active semester'}
                    </span>
                    {affected.length > 0 && (
                      <span className="text-[11px] font-medium tabular-nums text-slate-500">
                        Up to {MAX_SELECTED_SCHEDULES} per search
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span role="status" className="transfer-selection-count tabular-nums">
                      {selected.length} selected{hiddenSelected > 0 && ` · ${hiddenSelected} hidden by filter`}
                    </span>
                    {ROOM_TYPE_FILTERS.map(({ type, label }) => (
                      <label key={type} className="transfer-toolbar-btn gap-1.5">
                        <input type="checkbox" checked={roomTypeFilters.includes(type)}
                          onChange={event => toggleRoomType(type, event.target.checked)} className="h-3.5 w-3.5 accent-[#5A1220]" />
                        {label}
                      </label>
                    ))}
                    {affected.length > 0 && canEdit && (
                      <button
                        type="button"
                        disabled={busy || (selected.length === 0 && roomTypeFilters.length === 0)}
                        onClick={clearSelection}
                        className="transfer-toolbar-btn"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="transfer-table-scroll" role="region" aria-label="Schedule list" tabIndex={0}>
                <table className="transfer-table" role="table">
                  <caption className="sr-only">Schedules needing a room and recent assignments</caption>
                  <thead role="rowgroup">
                    <tr role="row">
                      <th scope="col"><span className="sr-only">Select</span></th>
                      <th scope="col">Class / section</th>
                      <th scope="col">Room / time</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody role="rowgroup">
                    {tableRows.map(row => {
                      const isSelected = selected.includes(row.id);
                      const isDisabled = !row.needs_attention || busy || !canEdit || row.can_reassign === false || !!row.pending_transfer_id || (!isSelected && selected.length >= MAX_SELECTED_SCHEDULES);
                      return (
                        <ScheduleSelectionRow
                          key={row.id}
                          row={row}
                          proposedPlacement={row.needs_attention ? proposed.get(row.id) : undefined}
                          isSelected={isSelected}
                          isDisabled={isDisabled}
                          restrictedNote={restrictedNote}
                          onToggle={toggleSchedule}
                        />
                      );
                    })}
                    {tableRows.length === 0 && (
                      <tr>
                        <td colSpan={4} className="transfer-table-empty">
                          <CheckCircle2 size={20} aria-hidden="true" />
                          <p>{roomTypeFilters.length > 0 ? 'No schedules match the selected room types.'
                            : data.schedules.length === 0 ? 'No on-site schedules in this semester.' : 'No room schedule reassignments needed.'}</p>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <p className="transfer-help">
                <Info size={14} aria-hidden="true" />
                <span>Lab classes need a lab. Locked schedules require revision. Temporarily online classes return to face-to-face when their new room is assigned.</span>
              </p>
            </section>}

            <section aria-label="Review proposed room schedule reassignments" className="transfer-review">
              <div className="transfer-panel-toolbar">
                <div className="flex flex-wrap items-start justify-between gap-2.5">
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-bold tracking-tight text-slate-900">Room reassignment review</h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Find suitable rooms to update draft schedules automatically and review proposals for submitted schedules.
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {!plan ? (
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-600">
                        {busy ? 'Checking…' : 'Ready to search'}
                      </span>
                    ) : (
                      <>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                            plan.groups.length > 0
                              ? 'bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200'
                              : 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200'
                          }`}
                        >
                          {plan.groups.length} ready
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                            unresolvedSummary.total > 0
                              ? 'bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-200'
                              : 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200'
                          }`}
                        >
                          {unresolvedSummary.total} failed
                        </span>
                        {unresolvedSummary.total > 0 && (
                          <button
                            type="button"
                            onClick={() => setFailuresOpen(true)}
                            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[#5A1220] bg-[#5A1220] px-2.5 text-xs font-semibold text-white transition hover:bg-[#430c17] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F5A623]"
                          >
                            <span>View Transfer Details</span>
                          </button>
                        )}
                        {plan.search_limit_reached && unresolvedSummary.total === 0 && (
                          <p role="status" className="transfer-meta">Search limit reached. Some room matches may be missing.</p>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div role="group" aria-label="Room schedule reassignment actions" className="transfer-workflow">
                <div className="transfer-finder">
                  <p className="transfer-meta">
                    Searches at each class’s scheduled day and time. Submitted schedules need Dean approval.
                  </p>
                  {!canReassign && (
                    <p className="transfer-meta text-rose-700">View only. Only schedules belonging to programs you manage can be reassigned.</p>
                  )}
                  <div className="flex flex-wrap gap-x-2">
                    <button
                      type="button"
                      disabled={!canSearch}
                      onClick={() => { editDraft({ roomPickerOpen: false, destinationRoomId: null }); void preview(); }}
                      className={`transfer-button grow basis-48 ${plan && plan.groups.length > 0 ? 'transfer-button-secondary' : 'transfer-button-primary'}`}
                    >
                      {busy && !plan && !roomPickerOpen ? <LoaderCircle size={16} className="transfer-spinner" aria-hidden="true" /> : <Search size={16} aria-hidden="true" />}
                      <span>{busy && !plan && !roomPickerOpen ? 'Finding rooms…' : 'Find suitable rooms'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={!canSearch}
                      aria-expanded={showRoomPicker}
                      aria-controls={showRoomPicker ? 'transfer-room-picker' : undefined}
                      onClick={toggleRoomPicker}
                      className="transfer-button transfer-button-secondary grow basis-28"
                    >
                      <ArrowRight size={16} aria-hidden="true" /> Transfer
                    </button>
                  </div>
                  {showRoomPicker && (
                    <div id="transfer-room-picker" aria-busy={loadedActiveKey !== activeKey} className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                      {loadedActiveKey !== activeKey && departmentRooms.length === 0 ? (
                        <p role="status" className="transfer-meta">Checking department rooms…</p>
                      ) : departmentRooms.length === 0 ? (
                        <p role="status" className="transfer-meta">No available rooms are assigned to the selected department.</p>
                      ) : (
                        <DepartmentRoomForm
                          rooms={departmentRooms}
                          compatibleRoomIds={compatibleRoomIds}
                          room={destinationRoom}
                          disabled={!canSearch}
                          checking={busy && !plan}
                          onRoomChange={roomId => { clearPlan({ destinationRoomId: roomId }); setError(''); }}
                          onPreview={roomId => void preview([roomId])}
                        />
                      )}
                    </div>
                  )}
                  {!selected.length && affected.length > 0 && (
                    <p className="transfer-meta text-amber-800">Select at least one schedule to find rooms.</p>
                  )}
                </div>

                <article aria-label="Proposed room schedule reassignments" className="transfer-results">
                  <p role="status" className="sr-only">
                    {busy
                      ? (plan ? (workflow === 'apply' ? 'Applying room schedule reassignments…' : 'Submitting room schedule reassignments…') : 'Checking room availability…')
                      : plan
                        ? `${plan.groups.length} proposed transfers. ${unresolvedSummary.total} unresolved.`
                        : ''}
                  </p>
                  <div className="transfer-results-scroll" role="region" aria-label="Room suggestions" tabIndex={0} aria-busy={busy}>
                    <div className="transfer-results-subheading">
                      <h4>Available room suggestions</h4>
                    </div>
                    {!plan && (
                      <div className="transfer-empty">
                        {busy ? (
                          <div className="flex flex-col items-center justify-center py-6 text-center">
                            <LoaderCircle size={22} className="transfer-spinner text-[#5A1220]" aria-hidden="true" />
                            <p className="mt-2 font-semibold text-slate-800">Checking room availability…</p>
                            <p className="transfer-meta max-w-xs">Matching room types and checking schedule conflicts.</p>
                          </div>
                        ) : affected.length ? (
                          <div>
                            <div className="flex items-center gap-2 text-slate-800">
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#5A1220]/[0.07] text-[#5A1220]">
                                <DoorOpen size={15} aria-hidden="true" />
                              </span>
                              <div>
                                <p className="text-[13px] font-bold text-slate-900">Available rooms will appear here.</p>
                                <p className="text-[11px] text-slate-500">Find suitable rooms for the selected schedules.</p>
                              </div>
                            </div>
                            <ul className="mt-3 space-y-1.5 border-t border-slate-200/80 pt-3 text-xs text-slate-600">
                              <li className="flex items-start gap-2">
                                <CheckCircle2 size={13} aria-hidden="true" className="mt-0.5 shrink-0 text-[#5A1220]" />
                                <span>Matches room type (lecture, laboratory, or field) and valid room access.</span>
                              </li>
                              <li className="flex items-start gap-2">
                                <CheckCircle2 size={13} aria-hidden="true" className="mt-0.5 shrink-0 text-[#5A1220]" />
                                <span>Checks section, instructor, and linked meeting conflicts together.</span>
                              </li>
                              <li className="flex items-start gap-2">
                                <CheckCircle2 size={13} aria-hidden="true" className="mt-0.5 shrink-0 text-[#5A1220]" />
                                <span>Separates immediate draft updates from requests requiring Dean approval.</span>
                              </li>
                            </ul>
                            {!selected.length && <p className="transfer-meta mt-2.5 font-medium text-slate-700">Choose schedules from the list to get started.</p>}
                          </div>
                        ) : (
                          <div className="flex flex-col items-center justify-center py-6 text-center">
                            <CheckCircle2 size={22} aria-hidden="true" className="text-emerald-600" />
                            <p className="mt-2 font-semibold text-slate-800">No room suggestions needed.</p>
                            <p className="transfer-meta">Room suggestions appear when schedules need a replacement.</p>
                          </div>
                        )}
                      </div>
                    )}

                    {plan && (
                      <div className="space-y-2.5">
                        {unresolvedSummary.total > 0 && (
                          <UnresolvedTransfersSummary
                            suggestionsCount={plan.groups.length}
                            summary={unresolvedSummary}
                            searchLimitReached={plan.search_limit_reached}
                            hasGroups={plan.groups.length > 0}
                          />
                        )}
                        {otherRooms.length > 0 && (
                          <details open className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                            <summary className="cursor-pointer text-xs font-semibold text-slate-800">Other suitable rooms ({otherRooms.length})</summary>
                            <p className="transfer-meta">Matched to at least one selected class at search time.</p>
                            <ul className="mt-2 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto" aria-label="Other suitable rooms">
                              {otherRooms.map(room => (
                                <li key={room.id} className="max-w-full break-words rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-800">{room.room_code}</li>
                              ))}
                            </ul>
                          </details>
                        )}
                        {plan.groups.map(group => (
                          <SuggestionGroupCard
                            key={group.key}
                            group={group}
                            selected={groups.includes(group.key)}
                            disabled={busy || !canEdit}
                            rooms={recommendationRoomDetails}
                            meeting={meeting}
                            roomName={roomName}
                            onToggle={key => editDraft({ groups: groups.includes(key) ? groups.filter(item => item !== key) : [...groups, key] })}
                          />
                        ))}
                        {plan.groups.length === 0 && unresolvedSummary.total === 0 && otherRooms.length === 0 && (
                          <p className="transfer-empty text-center">No transfers ready.</p>
                        )}
                      </div>
                    )}
                  </div>
                </article>

                {plan && plan.groups.length > 0 && (
                  <div className="transfer-confirm">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p role="status" className="transfer-confirm-count">{groups.length} of {plan.groups.length} classes selected for transfer</p>
                    </div>
                    <p className="transfer-meta">
                      {workflow === 'apply'
                        ? 'Draft schedules are updated immediately. Linked meetings stay together and availability is rechecked when applied.'
                        : workflow === 'mixed'
                          ? `${applyCount} draft ${applyCount === 1 ? 'class is' : 'classes are'} updated immediately. ${approvalCount} submitted ${approvalCount === 1 ? 'class requires' : 'classes require'} Dean approval.`
                          : 'The changes take effect when the Dean approves. Linked meetings stay together and room availability is checked again at approval.'}
                    </p>
                    {!canSubmit && (
                      <p className="transfer-meta text-rose-700">Only the department Secretary, Director or the program&apos;s Program Head can submit room schedule reassignments.</p>
                    )}
                    <button
                      type="button"
                      disabled={busy || !groups.length || !canSubmit}
                      onClick={() => setConfirmSubmit(true)}
                      className="transfer-button transfer-button-primary"
                    >
                      {busy && <LoaderCircle size={16} className="transfer-spinner" aria-hidden="true" />}
                      <span>{busy ? busyLabel : actionLabel}</span>
                    </button>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}
      </div>
    </Modal>
    {open && historyOpen && <RoomReassignmentHistory onClose={() => setHistoryOpen(false)} />}
    <UnsuccessfulTransfersModal
      isOpen={open && data !== null && failuresOpen}
      onClose={() => setFailuresOpen(false)}
      records={unresolvedRecords}
      searchLimitReached={Boolean(plan?.search_limit_reached)}
      formatMeetingTime={meetingTime}
    />
    <ConfirmModal
      isOpen={open && canSubmit && confirmSubmit}
      title={confirmCopy.title}
      message={confirmCopy.message}
      confirmLabel={confirmCopy.label}
      variant="maroon"
      isConfirming={busy}
      onConfirm={submit}
      onCancel={() => { if (!busy) setConfirmSubmit(false); }}
    />
  </>;
}
