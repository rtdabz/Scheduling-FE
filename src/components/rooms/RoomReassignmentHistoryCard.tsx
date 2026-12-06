import { useId, useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Calendar, ChevronDown, ChevronUp, Clock, User } from 'lucide-react';
import Badge, { type BadgeTone } from '../ui/Badge';
import DataTable from '../ui/DataTable';
import { ModalNotice } from '../ui/ModalForm';
import { useDataTable } from '../ui/useDataTable';
import {
  historyStatusGroupOf,
  isLinkedOnlineSession,
  roomTransferChangeLabel,
  roomTransferDetailChanges,
  roomTransferMovedCount,
  roomTransferSessionType,
  ROOM_TRANSFER_STATUS_LABELS,
  type HistoryStatusGroup,
  type RoomTransferPlacement,
  type RoomTransferRequest,
} from '../../lib/roomRecovery';
import { formatTime12h } from '../../lib/timeGrid';

type TransferChange = RoomTransferRequest['changes'][number];

interface MeetingComparisonRow {
  key: string;
  course: string;
  courseTitle: string | null;
  section: string;
  sessionType: string;
  linkedOnline: boolean;
  restoresFaceToFace: boolean;
  changeLabel: string;
  before: RoomTransferPlacement;
  after: RoomTransferPlacement;
  beforeTime: string;
  afterTime: string;
  roomChanged: boolean;
  timeChanged: boolean;
}

const STATUS_BADGE_TONES: Record<HistoryStatusGroup, BadgeTone> = {
  pending: 'warning',
  approved: 'success',
  rejected: 'danger',
  legacy: 'neutral',
};

const CHANGED_MARK = 'rounded bg-[#C9952A]/20 px-1.5 py-0.5 font-bold text-[#5A1220]';

const formatPlacementTime = (placement: RoomTransferPlacement): string =>
  `${placement.day} · ${formatTime12h(placement.start_time)} – ${formatTime12h(placement.end_time)}`;

const formatRecordedTimestamp = (iso?: string | null): string | null => {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
};

const isMissingLabel = (value: string, placeholder: string): boolean =>
  !value || value.trim().toLowerCase() === placeholder.toLowerCase();

function toMeetingRow(change: TransferChange): MeetingComparisonRow {
  const beforeTime = formatPlacementTime(change.before);
  const afterTime = formatPlacementTime(change.after);
  const linkedOnline = isLinkedOnlineSession(change);
  return {
    key: String(change.schedule_id),
    course: change.course,
    courseTitle: change.preview_schedule?.course?.course_name ?? null,
    section: change.section,
    sessionType: roomTransferSessionType(change),
    linkedOnline,
    restoresFaceToFace: Boolean(change.temporarily_online),
    changeLabel: roomTransferChangeLabel(change),
    before: change.before,
    after: change.after,
    beforeTime,
    afterTime,
    roomChanged: !linkedOnline && change.before.room !== change.after.room,
    timeChanged: beforeTime !== afterTime,
  };
}

/** Expandable historical reassignment request card with paginated Original vs. Proposed meetings comparison. */
export default function RoomReassignmentHistoryCard({
  request,
  expanded,
  onToggle,
}: {
  request: RoomTransferRequest;
  expanded: boolean;
  onToggle: () => void;
}) {
  const panelId = useId();
  const group = historyStatusGroupOf(request.status);
  const changes = useMemo(() => roomTransferDetailChanges(request), [request]);
  const rows = useMemo(() => changes.map(toMeetingRow), [changes]);
  const movedCount = useMemo(() => roomTransferMovedCount(request), [request]);
  const linkedOnlineCount = changes.length - movedCount;

  const submittedAt = formatRecordedTimestamp(request.submitted_at);
  const deanReviewedAt = formatRecordedTimestamp(request.dean_reviewed_at);
  const reviewedAt = formatRecordedTimestamp(request.reviewed_at);
  const vpaaDecided = !request.dean_only && (request.status === 'approved' || request.status === 'rejected_by_vpaa');
  const submitterMissing = isMissingLabel(request.submitted_by, 'Submitter unavailable');

  const columns = useMemo<ColumnDef<MeetingComparisonRow>[]>(() => [
    {
      id: 'class',
      accessorFn: (row) => `${row.course} ${row.courseTitle ?? ''} ${row.section}`,
      header: 'Class & section',
      cell: ({ row: { original: row } }) => {
        const courseMissing = isMissingLabel(row.course, 'Unknown course');
        const sectionMissing = isMissingLabel(row.section, 'Unknown section');
        const unchanged = !row.roomChanged && !row.timeChanged;

        return (
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={courseMissing ? 'italic text-slate-500' : 'font-bold text-[#5A1220]'}>
                {row.course}
              </span>
              {row.linkedOnline && (
                <Badge tone="info" shape="tag" className="sm:hidden">
                  Linked online
                </Badge>
              )}
            </div>
            {row.courseTitle && (
              <p className="break-words text-[11px] font-normal text-slate-600">{row.courseTitle}</p>
            )}
            <p className={`text-[11px] ${sectionMissing ? 'italic text-slate-500' : 'font-medium text-slate-500'}`}>
              {row.section}
            </p>

            {/* Mobile stacked Original vs. Proposed comparison */}
            <div className="mt-2 space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-xs sm:hidden">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-slate-700">{row.sessionType}</span>
                <Badge tone={unchanged ? 'neutral' : 'brand'} shape="tag">{row.changeLabel}</Badge>
              </div>
              <div className="grid gap-1.5 pt-1">
                <div>
                  <span className="block text-[10px] font-bold uppercase tracking-wide text-slate-500">Original</span>
                  <span className="font-medium text-slate-700">{row.before.room}</span>
                  <span className="block text-[11px] text-slate-500">{row.beforeTime}</span>
                </div>
                <div className="border-t border-slate-200/80 pt-1">
                  <span className="block text-[10px] font-bold uppercase tracking-wide text-[#5A1220]">Proposed</span>
                  <span className={row.roomChanged ? CHANGED_MARK : 'font-medium text-slate-700'}>
                    {row.after.room}
                  </span>
                  <span className={`block text-[11px] ${row.timeChanged ? `${CHANGED_MARK} mt-0.5 inline-block` : 'text-slate-600'}`}>
                    {unchanged ? 'Same as original' : row.afterTime}
                  </span>
                </div>
              </div>
            </div>
          </div>
        );
      },
    },
    {
      id: 'session_type',
      accessorKey: 'sessionType',
      header: 'Meeting type',
      meta: { headerClassName: 'hidden sm:table-cell whitespace-nowrap', cellClassName: 'hidden sm:table-cell' },
      cell: ({ row: { original: row } }) => (
        <div className="flex flex-col items-start gap-1">
          <span className="font-medium text-slate-700">{row.sessionType}</span>
          {row.linkedOnline && (
            <Badge tone="info" shape="tag">
              Linked online session
            </Badge>
          )}
          {row.restoresFaceToFace && (
            <Badge tone="warning" shape="tag">
              Restores face-to-face
            </Badge>
          )}
        </div>
      ),
    },
    {
      id: 'change',
      accessorKey: 'changeLabel',
      header: 'Change',
      meta: { headerClassName: 'hidden md:table-cell whitespace-nowrap', cellClassName: 'hidden md:table-cell' },
      cell: ({ row: { original: row } }) => {
        const unchanged = !row.roomChanged && !row.timeChanged;
        return (
          <Badge tone={unchanged ? 'neutral' : 'brand'} shape="tag">
            {row.changeLabel}
          </Badge>
        );
      },
    },
    {
      id: 'original',
      accessorFn: (row) => `${row.before.room} ${row.beforeTime}`,
      header: 'Original',
      meta: { headerClassName: 'hidden sm:table-cell whitespace-nowrap', cellClassName: 'hidden sm:table-cell' },
      cell: ({ row: { original: row } }) => (
        <div className="min-w-0 text-slate-600">
          <p className="font-medium text-slate-700">{row.before.room}</p>
          <p className="mt-0.5 whitespace-nowrap text-[11px] font-normal text-slate-500 tabular-nums">
            {row.beforeTime}
          </p>
        </div>
      ),
    },
    {
      id: 'proposed',
      accessorFn: (row) => `${row.after.room} ${row.afterTime}`,
      header: 'Proposed',
      meta: { headerClassName: 'hidden sm:table-cell whitespace-nowrap', cellClassName: 'hidden sm:table-cell' },
      cell: ({ row: { original: row } }) => {
        const unchanged = !row.roomChanged && !row.timeChanged;
        return (
          <div className="relative min-w-0">
            <p>
              <span className={row.roomChanged ? CHANGED_MARK : 'font-medium text-slate-700'}>
                {row.after.room}
              </span>
              {row.roomChanged && <span className="sr-only"> (new room)</span>}
            </p>
            {unchanged ? (
              <p className="mt-0.5 text-[11px] italic text-slate-500">Same as original</p>
            ) : (
              <p className="mt-0.5 whitespace-nowrap text-[11px] tabular-nums">
                <span className={row.timeChanged ? CHANGED_MARK : 'font-medium text-slate-600'}>
                  {row.afterTime}
                </span>
                {row.timeChanged && <span className="sr-only"> (new day or time)</span>}
              </p>
            )}
          </div>
        );
      },
    },
  ], []);

  const table = useDataTable({
    data: rows,
    columns,
    pageSize: rows.length > 10 ? 10 : false,
    getRowId: (row) => row.key,
  });

  const leftBorderAccent = group === 'pending'
    ? 'border-l-4 border-l-[#F5A623]'
    : group === 'rejected'
      ? 'border-l-4 border-l-red-400'
      : group === 'approved'
        ? 'border-l-4 border-l-emerald-500'
        : 'border-l-4 border-l-slate-300';

  return (
    <article
      className={`overflow-hidden rounded-xl border border-[#E2D9D0] bg-white transition-colors ${leftBorderAccent}`}
      aria-label={`${request.department || 'Department'} room reassignment request`}
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={onToggle}
        className="flex w-full cursor-pointer flex-col gap-2 px-4 py-3 text-left transition-colors hover:bg-[#F7F4F0]/55 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#C9952A]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Badge tone={STATUS_BADGE_TONES[group]} shape="pill" dot>
              {ROOM_TRANSFER_STATUS_LABELS[request.status]}
            </Badge>
            <span className="min-w-0 break-words text-sm font-bold text-slate-900">
              {request.department || 'Department unavailable'}
            </span>
            <Badge tone="brand" shape="tag">
              {request.semester_label || 'Academic period unrecorded'}
            </Badge>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="rounded-md bg-[#F7F4F0] px-2 py-0.5 text-xs font-semibold tabular-nums text-[#5A1220] ring-1 ring-inset ring-[#E2D9D0]">
              {movedCount} affected {movedCount === 1 ? 'meeting' : 'meetings'}
            </span>
            {linkedOnlineCount > 0 && (
              <Badge tone="info" shape="tag" className="tabular-nums">
                +{linkedOnlineCount} linked online
              </Badge>
            )}
            <span
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-500"
              aria-hidden="true"
            >
              {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <User size={12} aria-hidden="true" className="shrink-0 text-slate-400" />
            Submitted by{' '}
            <span className={submitterMissing ? 'italic text-slate-500' : 'font-medium text-slate-700'}>
              {request.submitted_by}
            </span>
          </span>
          {submittedAt && (
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <Clock size={12} aria-hidden="true" className="shrink-0 text-slate-400" />
              {submittedAt}
            </span>
          )}
          {group === 'legacy' && (
            <span className="inline-flex items-center gap-1 text-slate-500">
              <Calendar size={12} aria-hidden="true" className="shrink-0 text-slate-400" />
              Recorded prior to approval workflow
            </span>
          )}
        </div>
      </button>

      {expanded && (
        <div id={panelId} className="space-y-3 border-t border-slate-100 bg-[#F7F4F0]/40 px-4 py-3.5">
          {(deanReviewedAt || (vpaaDecided && reviewedAt) || request.enables_sunday || request.rejection_reason) && (
            <div className="space-y-2">
              {(deanReviewedAt || (vpaaDecided && reviewedAt)) && (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600">
                  {deanReviewedAt && (
                    <span>
                      Dean reviewed: <strong className="font-semibold text-slate-800">{deanReviewedAt}</strong>
                    </span>
                  )}
                  {vpaaDecided && reviewedAt && (
                    <span>
                      VPAA reviewed: <strong className="font-semibold text-slate-800">{reviewedAt}</strong>
                    </span>
                  )}
                </div>
              )}

              {request.enables_sunday && (
                <ModalNotice tone="warning">
                  Final approval also enables Sunday classes for {request.department}.
                </ModalNotice>
              )}

              {request.rejection_reason && (
                <ModalNotice tone="error">
                  Rejection reason: {request.rejection_reason}
                </ModalNotice>
              )}
            </div>
          )}

          <DataTable
            table={table}
            variant="embedded"
            density="compact"
            showPagination={rows.length > 10}
            totalLabel="meetings"
            pageSizeOptions={[10, 25, 50]}
            ariaLabel={`Affected meetings for ${request.department || 'department'} (${ROOM_TRANSFER_STATUS_LABELS[request.status]})`}
            className="overflow-hidden rounded-lg border border-slate-200 bg-white"
            scrollClassName="overflow-x-auto"
            emptyTitle="No meeting records found."
            emptyDescription="This historical record does not contain meeting change entries."
          />
        </div>
      )}
    </article>
  );
}
