import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, DoorOpen, History } from 'lucide-react';
import {
  getRecovery,
  historyStatusGroupOf,
  recoveryError,
  type HistoryStatusGroup,
  type RecoveryData,
  type RoomTransferRequest,
} from '../../lib/roomRecovery';
import Badge, { type BadgeTone } from '../ui/Badge';
import Modal from '../ui/Modal';
import { ModalButton, ModalNotice, ModalState } from '../ui/ModalForm';
import { buttonClass } from '../ui/buttonStyles';
import RoomPeriodSelect from './RoomPeriodSelect';
import RoomReassignmentHistoryCard from './RoomReassignmentHistoryCard';

type StatusFilter = 'all' | HistoryStatusGroup;

const GROUP_ORDER: readonly {
  key: HistoryStatusGroup;
  label: string;
  description: string;
  tone: BadgeTone;
}[] = [
  {
    key: 'pending',
    label: 'Pending approval',
    description: 'Awaiting Dean or VPAA review.',
    tone: 'warning',
  },
  {
    key: 'approved',
    label: 'Approved',
    description: 'Reviewed and approved through the approval workflow.',
    tone: 'success',
  },
  {
    key: 'rejected',
    label: 'Rejected',
    description: 'Declined by Dean or VPAA; original schedules remained unchanged.',
    tone: 'danger',
  },
  {
    key: 'legacy',
    label: 'Legacy records',
    description: 'Applied before the multi-stage approval workflow.',
    tone: 'neutral',
  },
];

export default function RoomReassignmentHistory({ onClose }: { onClose: () => void }) {
  const [periods, setPeriods] = useState<RecoveryData['semesters']>([]);
  const [periodId, setPeriodId] = useState<number | null>(null);
  const [result, setResult] = useState<{ periodId: number | null; data: RecoveryData } | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const controller = new AbortController();
    getRecovery(periodId ?? undefined, controller.signal)
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setPeriods(data.semesters.filter(period => !period.is_active));
        setResult({ periodId, data });
      })
      .catch(failure => {
        if (!controller.signal.aborted) setError(recoveryError(failure));
      });
    return () => controller.abort();
  }, [periodId, attempt]);

  const data = periodId !== null && result?.periodId === periodId && result.data.semester_id === periodId
    ? result.data
    : null;

  const transfers = useMemo(() => data?.transfers ?? [], [data]);
  const cases = useMemo(() => data?.cases ?? [], [data]);

  const counts = useMemo<Record<StatusFilter, number>>(() => {
    const next: Record<StatusFilter, number> = { all: transfers.length, pending: 0, approved: 0, rejected: 0, legacy: 0 };
    transfers.forEach((item) => {
      next[historyStatusGroupOf(item.status)] += 1;
    });
    return next;
  }, [transfers]);

  const groupedTransfers = useMemo<{
    meta: (typeof GROUP_ORDER)[number];
    items: RoomTransferRequest[];
  }[]>(() => {
    const groups: { meta: (typeof GROUP_ORDER)[number]; items: RoomTransferRequest[] }[] = [];
    GROUP_ORDER.forEach((meta) => {
      if (statusFilter !== 'all' && statusFilter !== meta.key) return;
      const items = transfers.filter((item) => historyStatusGroupOf(item.status) === meta.key);
      if (items.length > 0) groups.push({ meta, items });
    });
    return groups;
  }, [transfers, statusFilter]);

  const visibleTransfers = useMemo(
    () => groupedTransfers.flatMap((group) => group.items),
    [groupedTransfers],
  );

  const isExpanded = (item: RoomTransferRequest): boolean =>
    expandedMap[item.id] ?? visibleTransfers.length === 1;

  const visibleExpandedCount = visibleTransfers.filter(isExpanded).length;
  const allVisibleExpanded = visibleTransfers.length > 0 && visibleExpandedCount === visibleTransfers.length;

  const toggleAllVisible = () => {
    const nextExpanded = !allVisibleExpanded;
    setExpandedMap((prev) => {
      const next = { ...prev };
      visibleTransfers.forEach((item) => {
        next[item.id] = nextExpanded;
      });
      return next;
    });
  };

  const handlePeriodChange = (id: number | null) => {
    setPeriodId(id);
    setResult(null);
    setError('');
    setStatusFilter('all');
    setExpandedMap({});
  };

  const isLoading = !error && (result === null || (periodId !== null && data === null));

  const filterTabClass = (active: boolean) =>
    `selection-indicator inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5A1220]/30 ${
      active
        ? 'border-[#4e0a10] shadow-sm'
        : 'border-transparent text-slate-600 hover:bg-white hover:text-slate-900'
    }`;

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Room Reassignment History"
      description="Review room recovery incidents and reassignment requests archived by academic period."
      size="wide"
      icon={<History size={18} />}
      headerClassName="!items-center border-b border-[#F5A623]/25 bg-[#5A1220] !px-4 !py-3 sm:!px-5"
      bodyClassName="relative flex flex-col overscroll-contain sm:!overflow-hidden"
      footer={(
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-500">
            {data
              ? `${transfers.length} reassignment ${transfers.length === 1 ? 'request' : 'requests'} · ${cases.length} recovery ${cases.length === 1 ? 'incident' : 'incidents'}`
              : 'Historical records are read-only.'}
          </span>
          <ModalButton variant="secondary" onClick={onClose}>
            Close
          </ModalButton>
        </div>
      )}
    >
      <div className="border-b border-[#E2D9D0] bg-white px-4 py-2.5 sm:shrink-0 sm:px-5 sm:py-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <RoomPeriodSelect
            periods={periods}
            value={periodId}
            disabled={periods.length === 0 && result !== null}
            hint={
              periods.length === 0 && result !== null
                ? 'No past academic periods are available yet.'
                : periodId === null && periods.length > 0
                  ? 'Select an academic period to view historical incidents and requests.'
                  : undefined
            }
            onChange={handlePeriodChange}
          />

          {data && transfers.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 lg:justify-end">
              <div
                className="flex flex-wrap items-center gap-1 rounded-xl border border-[#E2D9D0] bg-[#F7F4F0] p-1"
                role="tablist"
                aria-label="Filter history by status"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === 'all'}
                  onClick={() => setStatusFilter('all')}
                  className={filterTabClass(statusFilter === 'all')}
                >
                  All{' '}
                  <span className="selection-indicator-count inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-bold leading-none tabular-nums">
                    {counts.all}
                  </span>
                </button>
                {GROUP_ORDER.filter((meta) => counts[meta.key] > 0).map((meta) => (
                  <button
                    key={meta.key}
                    type="button"
                    role="tab"
                    aria-selected={statusFilter === meta.key}
                    onClick={() => setStatusFilter(meta.key)}
                    className={filterTabClass(statusFilter === meta.key)}
                  >
                    {meta.key === 'legacy' ? 'Legacy' : meta.label === 'Pending approval' ? 'Pending' : meta.label}{' '}
                    <span className="selection-indicator-count inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-bold leading-none tabular-nums">
                      {counts[meta.key]}
                    </span>
                  </button>
                ))}
              </div>

              {visibleTransfers.length > 1 && (
                <button
                  type="button"
                  onClick={toggleAllVisible}
                  className={buttonClass({ variant: 'secondary', size: 'sm' })}
                >
                  {allVisibleExpanded ? 'Collapse all' : 'Expand all'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="relative space-y-5 px-4 py-4 sm:min-h-0 sm:flex-1 sm:overflow-y-auto sm:overscroll-contain sm:px-5 sm:py-5">
        {error ? (
          <ModalNotice tone="error" role="alert">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{error}</span>
              <button
                type="button"
                className={buttonClass({ variant: 'secondary', size: 'xs' })}
                onClick={() => {
                  setError('');
                  setAttempt((value) => value + 1);
                }}
              >
                Retry
              </button>
            </div>
          </ModalNotice>
        ) : isLoading ? (
          <ModalState loading title="Loading room reassignment history…" />
        ) : data === null ? (
          <ModalState
            icon={<CalendarClock size={26} />}
            title={periods.length === 0 ? 'No past academic periods' : 'Select an academic period'}
          >
            {periods.length === 0
              ? 'Past academic periods will appear here once a semester concludes.'
              : 'Choose a past academic period above to review its recovery incidents and room reassignment requests.'}
          </ModalState>
        ) : !cases.length && !transfers.length ? (
          <ModalState
            icon={<History size={26} />}
            title="No room reassignment records for this period."
          >
            No room recovery incidents or reassignment requests were recorded in the selected academic period.
          </ModalState>
        ) : (
          <>
            {cases.length > 0 && (
              <section aria-label="Room recovery incidents" className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <DoorOpen size={15} className="shrink-0 text-[#5A1220]" aria-hidden="true" />
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5A1220]">
                      Room recovery incidents
                    </h3>
                  </div>
                  <Badge tone="neutral" shape="pill" className="tabular-nums">
                    {cases.length} {cases.length === 1 ? 'incident' : 'incidents'}
                  </Badge>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {cases.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-[#E2D9D0] bg-white px-3.5 py-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Badge tone="brand" shape="tag">{item.room_code}</Badge>
                        <span className="text-xs font-semibold tabular-nums text-slate-600">
                          {item.meeting_count} affected {item.meeting_count === 1 ? 'meeting' : 'meetings'}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs text-slate-600">{item.reason}</p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {transfers.length > 0 && (
              <section aria-label="Room reassignment requests history" className="space-y-4">
                {groupedTransfers.map(({ meta, items }) => (
                  <div key={meta.key} className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                          {meta.label}
                        </h3>
                        <Badge tone={meta.tone} shape="pill" className="tabular-nums">
                          {items.length}
                        </Badge>
                      </div>
                      <p className="text-xs text-slate-500">{meta.description}</p>
                    </div>

                    <div className="space-y-2.5">
                      {items.map((item) => (
                        <RoomReassignmentHistoryCard
                          key={item.id}
                          request={item}
                          expanded={isExpanded(item)}
                          onToggle={() => setExpandedMap((prev) => ({ ...prev, [item.id]: !isExpanded(item) }))}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </section>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
