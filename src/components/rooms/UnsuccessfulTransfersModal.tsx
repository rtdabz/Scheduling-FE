import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clock,
  DoorOpen,
  Filter,
  Layers,
  ShieldAlert,
  UserX,
} from 'lucide-react';
import Modal from '../ui/Modal';
import {
  summarizeFailureRecords,
  type FailureFilterBucket,
  type RecoveryFailureCategory,
  type RecoveryMeeting,
  type UnresolvedFailureRecord,
} from '../../lib/roomRecovery';

const FAILURE_CATEGORY_STYLES: Record<RecoveryFailureCategory, { badge: string; icon: typeof AlertTriangle }> = {
  room_availability: { badge: 'border-amber-200 bg-amber-50 text-amber-900', icon: DoorOpen },
  room_type: { badge: 'border-rose-200 bg-rose-50 text-[#5A1220]', icon: Layers },
  capacity: { badge: 'border-orange-200 bg-orange-50 text-orange-900', icon: AlertTriangle },
  instructor_conflict: { badge: 'border-red-200 bg-red-50 text-red-800', icon: UserX },
  scheduling_restriction: { badge: 'border-slate-200 bg-slate-100 text-slate-700', icon: ShieldAlert },
};

interface UnsuccessfulTransfersModalProps {
  isOpen: boolean;
  onClose: () => void;
  records: UnresolvedFailureRecord[];
  searchLimitReached: boolean;
  formatMeetingTime: (row: RecoveryMeeting) => string;
  loading?: boolean;
  error?: string;
}

const formatMeetingRoom = (entry: RecoveryMeeting) =>
  entry.mode === 'online' && !entry.temporarily_online ? 'Online' : entry.room || 'Room TBA';

const FILTER_OPTIONS: { key: FailureFilterBucket; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'room_availability', label: 'Room Availability' },
  { key: 'scheduling_restriction', label: 'Scheduling Restrictions' },
];

export default function UnsuccessfulTransfersModal({
  isOpen,
  onClose,
  records,
  searchLimitReached,
  formatMeetingTime,
  loading = false,
  error = '',
}: UnsuccessfulTransfersModalProps) {
  const [filter, setFilter] = useState<FailureFilterBucket>('all');
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [prevOpen, setPrevOpen] = useState(isOpen);
  const [prevRecords, setPrevRecords] = useState(records);

  if (prevOpen !== isOpen || prevRecords !== records) {
    setPrevOpen(isOpen);
    setPrevRecords(records);
    if (isOpen) {
      setFilter('all');
      setExpandedMap({});
    }
  }

  const summary = useMemo(() => summarizeFailureRecords(records), [records]);

  const filteredRecords = useMemo(() => {
    if (filter === 'all') return records;
    return records.filter(record => record.filterBucket === filter);
  }, [filter, records]);

  const isRecordExpanded = (record: UnresolvedFailureRecord, visibleCount: number) =>
    expandedMap[record.key] ?? visibleCount === 1;

  const visibleExpandedCount = filteredRecords.filter(record => isRecordExpanded(record, filteredRecords.length)).length;
  const allVisibleExpanded = filteredRecords.length > 0 && visibleExpandedCount === filteredRecords.length;
  const noneVisibleExpanded = visibleExpandedCount === 0;

  const setAllVisibleExpanded = (expanded: boolean) => {
    setExpandedMap(prev => {
      const next = { ...prev };
      filteredRecords.forEach(record => {
        next[record.key] = expanded;
      });
      return next;
    });
  };

  const countForFilter = (bucket: FailureFilterBucket) => {
    if (bucket === 'all') return summary.total;
    if (bucket === 'room_availability') return summary.roomAvailability;
    return summary.schedulingRestrictions;
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Unsuccessful Room Transfers"
      description="Inspect affected schedules, failure categories, and scheduling restrictions."
      size="wide"
      className="unresolved-transfers-modal"
      headerClassName="!items-center border-b border-[#F5A623]/25 bg-[#5A1220] !px-4 !py-2.5 sm:!px-5 sm:!py-3"
      titleClassName="text-[15px] font-semibold leading-tight tracking-tight text-white sm:text-base"
      bodyClassName="flex min-h-0 flex-1 flex-col bg-[#F8FAFC] p-0"
      closeOnEscape
      closeOnOverlayClick
      showCloseButton
    >
      <div
        className="unresolved-modal-shell flex min-h-0 flex-1 flex-col"
        data-workflow-guide-scope="room-reassignment-failures"
      >
        {/* Summary statistics */}
        <div className="unresolved-modal-stats shrink-0 border-b border-slate-200 bg-white px-4 py-3 sm:px-5">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Total Unsuccessful
              </p>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-slate-900">{summary.total}</p>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-900">
                Room Availability Issues
              </p>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-amber-950">{summary.roomAvailability}</p>
            </div>
            <div className="rounded-lg border border-[#5A1220]/15 bg-[#5A1220]/[0.03] px-3 py-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#5A1220]">
                Scheduling Restrictions
              </p>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-[#5A1220]">
                {summary.schedulingRestrictions}
              </p>
            </div>
          </div>
          {searchLimitReached && (
            <p className="mt-2.5 flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-950">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#F5A623]" aria-hidden="true" />
              Search limit reached before every alternative could be tested. Select fewer classes to verify more rooms.
            </p>
          )}
        </div>

        {/* Filter and bulk expand/collapse controls */}
        <div className="unresolved-modal-toolbar flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 bg-[#F8FAFC] px-4 py-2.5 sm:px-5">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter unsuccessful transfers">
            <span className="mr-1 inline-flex items-center gap-1 text-xs font-semibold text-slate-500">
              <Filter className="h-3.5 w-3.5" aria-hidden="true" />
              Filter
            </span>
            {FILTER_OPTIONS.map(option => {
              const active = filter === option.key;
              const count = countForFilter(option.key);
              return (
                <button
                  key={option.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(option.key)}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition ${
                    active
                      ? 'border-[#5A1220] bg-[#5A1220] text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <span>{option.label}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={filteredRecords.length === 0 || allVisibleExpanded}
              onClick={() => setAllVisibleExpanded(true)}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Expand All
            </button>
            <button
              type="button"
              disabled={filteredRecords.length === 0 || noneVisibleExpanded}
              onClick={() => setAllVisibleExpanded(false)}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Collapse All
            </button>
          </div>
        </div>

        {/* Scrollable record list */}
        <div
          className="unresolved-modal-list min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-5 sm:py-4"
          aria-label="Unsuccessful transfer records"
        >
          {loading ? (
            <div className="space-y-2.5" aria-busy="true" aria-label="Loading unsuccessful transfers">
              {[0, 1, 2].map(item => (
                <div key={item} className="rounded-lg border border-slate-200 bg-white p-3.5">
                  <div className="h-4 w-48 animate-pulse rounded bg-slate-200" />
                  <div className="mt-2 h-3.5 w-72 animate-pulse rounded bg-slate-100" />
                </div>
              ))}
              <p className="pt-1 text-center text-xs text-slate-500">Loading unsuccessful transfer details...</p>
            </div>
          ) : error ? (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              {error}
            </div>
          ) : records.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-6 text-center">
              <p className="text-sm font-semibold text-slate-800">No unsuccessful transfers</p>
              <p className="mt-1 text-xs text-slate-500">
                All evaluated schedules have ready room transfer proposals.
              </p>
            </div>
          ) : filteredRecords.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-6 text-center">
              <p className="text-sm font-semibold text-slate-800">No transfers in this category</p>
              <p className="mt-1 text-xs text-slate-500">
                Try another category or reset to view all {records.length} unsuccessful transfer records.
              </p>
              <button
                type="button"
                onClick={() => setFilter('all')}
                className="mt-3 rounded-md border border-[#5A1220]/30 bg-white px-3 py-1.5 text-xs font-semibold text-[#5A1220] hover:bg-[#5A1220]/5"
              >
                Show all ({records.length})
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredRecords.map(record => {
                const expanded = isRecordExpanded(record, filteredRecords.length);
                const categoryStyle = FAILURE_CATEGORY_STYLES[record.classification.category];
                const CategoryIcon = categoryStyle.icon;
                const primaryMeeting = record.meetings[0];
                const primaryTime = primaryMeeting ? formatMeetingTime(primaryMeeting) : 'Schedule time unavailable';
                const primaryRoom = primaryMeeting ? formatMeetingRoom(primaryMeeting) : 'Original room unavailable';
                const extraMeetingsCount = record.meetings.length > 1 ? record.meetings.length - 1 : 0;

                return (
                  <article
                    key={record.key}
                    className={`rounded-lg border bg-white transition ${
                      expanded ? 'border-slate-300' : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() =>
                        setExpandedMap(prev => ({
                          ...prev,
                          [record.key]: !expanded,
                        }))
                      }
                      className="flex w-full flex-col gap-2 px-3.5 py-3 text-left sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-bold text-slate-900">{record.course}</span>
                          <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                            {record.section}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold ${categoryStyle.badge}`}
                          >
                            <CategoryIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>{record.classification.label}</span>
                          </span>
                          {record.classification.detailLabel && (
                            <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                              {record.classification.detailLabel}
                            </span>
                          )}
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                            <span className="font-medium text-slate-700">{primaryTime}</span>
                            {extraMeetingsCount > 0 && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                +{extraMeetingsCount} linked
                              </span>
                            )}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <DoorOpen className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                            <span>
                              Original room: <strong className="font-semibold text-slate-800">{primaryRoom}</strong>
                            </span>
                          </span>
                        </div>
                      </div>

                      <span className="inline-flex shrink-0 items-center gap-1 self-start rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 sm:self-center">
                        <span>{expanded ? 'Hide details' : 'Details'}</span>
                        {expanded ? (
                          <ChevronUp className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                        )}
                      </span>
                    </button>

                    {expanded && (
                      <div className="border-t border-slate-100 bg-slate-50/60 px-3.5 py-3 text-xs text-slate-700">
                        <div>
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                            Failure Reason ({record.classification.label})
                          </p>
                          <p className="mt-1 leading-relaxed text-slate-800">{record.reason}</p>
                        </div>

                        {record.meetings.length > 0 && (
                          <div className="mt-3">
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                              Original Schedule Details
                            </p>
                            <div className="mt-1.5 space-y-1.5">
                              {record.meetings.map(entry => (
                                <div
                                  key={entry.id}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5"
                                >
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                    <span className="font-semibold text-slate-900">
                                      {formatMeetingTime(entry)}
                                    </span>
                                    <span className="text-slate-600">
                                      Room:{' '}
                                      <strong className="font-medium text-slate-800">
                                        {formatMeetingRoom(entry)}
                                      </strong>
                                    </span>
                                  </div>
                                  {(entry.temporarily_online || entry.mode) && (
                                    <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                                      {entry.temporarily_online ? 'Temporarily online' : entry.mode}
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-200 bg-white px-4 py-2.5 sm:px-5">
          <p className="text-xs text-slate-500">
            Showing <strong className="font-semibold text-slate-700">{filteredRecords.length}</strong> of{' '}
            <strong className="font-semibold text-slate-700">{summary.total}</strong> unsuccessful transfer records
          </p>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}
