import { useRef, useState } from 'react';
import { Bell, Clock, Eye } from 'lucide-react';
import Modal from '../ui/Modal';
import RoomTransferSchedulesTable from './RoomTransferSchedulesTable';
import { ROOM_TRANSFER_STATUS_LABELS, roomTransferMovedCount, type RoomTransferRequest } from '../../lib/roomRecovery';

type Status = RoomTransferRequest['status'];
export default function SecretaryRoomTransferRequests({ requests, isOpen, loading, onOpen, onClose, linkedId }: {
  requests: RoomTransferRequest[]; isOpen: boolean; loading: boolean; onOpen: () => void; onClose: () => void; linkedId: string | null;
}) {
  const [status, setStatus] = useState<Status | 'all'>('all');
  const opener = useRef<HTMLButtonElement>(null);
  const pending = requests.filter(item => item.status === 'pending_dean' || item.status === 'pending_vpaa');
  const linked = requests.find(item => item.id === linkedId);
  const selectedStatus = linked?.status ?? status;
  if (!requests.length && !isOpen) return null;
  const deanCount = pending.filter(item => item.status === 'pending_dean').length;
  const vpaaCount = pending.length - deanCount;
  const close = () => { onClose(); window.setTimeout(() => opener.current?.focus(), 0); };

  return <>
    <section
      aria-label="Submitted room schedule reassignment requests"
      className={`mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 ${
        pending.length > 0 ? 'border-amber-200/90 bg-amber-50/55' : 'border-slate-200 bg-white'
      }`}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <span
          aria-hidden="true"
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${
            pending.length > 0 ? 'bg-[#F5A623]/20 text-[#8A5A12]' : 'bg-slate-100 text-slate-500'
          }`}
        >
          {pending.length > 0 ? <Clock size={13} /> : <Bell size={13} />}
        </span>
        <h3 className="text-xs font-bold tracking-tight text-slate-900" style={{ fontFamily: 'inherit' }}>
          Room schedule reassignment requests
        </h3>
        <span
          role="status"
          aria-label="Pending room schedule reassignment requests"
          className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold tabular-nums ring-1 ring-inset ${
            pending.length > 0
              ? 'bg-white text-slate-800 ring-amber-300/70'
              : 'bg-slate-50 text-slate-600 ring-slate-200'
          }`}
        >
          {pending.length} pending {pending.length === 1 ? 'request' : 'requests'}
        </span>
        {deanCount > 0 && (
          <span className="rounded-md bg-amber-100/80 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-amber-900 ring-1 ring-inset ring-amber-300/60">
            Pending Dean Approval: {deanCount}
          </span>
        )}
        {vpaaCount > 0 && (
          <span className="rounded-md bg-amber-100/80 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-amber-900 ring-1 ring-inset ring-amber-300/60">
            Pending VPAA Approval: {vpaaCount}
          </span>
        )}
        {pending.length === 0 && <span className="text-xs text-slate-500">No requests awaiting approval.</span>}
      </div>
      <button
        ref={opener}
        type="button"
        disabled={loading}
        onClick={() => { setStatus('all'); onOpen(); }}
        aria-haspopup="dialog"
        className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md bg-[#5A1220] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#430C17] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5A623] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Eye size={13} aria-hidden="true" />
        View Details
      </button>
    </section>
    <Modal
      isOpen={isOpen}
      onClose={close}
      title="Submitted room schedule reassignments"
      description="Track Dean and VPAA approval. Your schedules stay unchanged until final approval."
      size="xl"
      className="submitted-transfers-modal"
      headerClassName="!items-center border-b border-[#F5A623]/25 bg-[#5A1220] !px-4 !py-2.5 sm:!px-5 sm:!py-3"
      titleClassName="text-[15px] font-bold leading-5 tracking-tight text-white"
    >
      <div data-workflow-guide-scope="room-reassignment-requests" className="p-4 sm:p-5">
        <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <p className="text-sm font-semibold text-slate-800">{requests.length} submitted requests · {requests.reduce((count, item) => count + roomTransferMovedCount(item), 0)} schedules</p>
          <label className="text-xs font-semibold text-slate-600">Approval status<select aria-label="Submitted transfer approval status" value={selectedStatus} onChange={event => { setStatus(event.target.value as Status | 'all'); if (linkedId) onOpen(); }} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 sm:w-auto"><option value="all">All requests</option>{Object.entries(ROOM_TRANSFER_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </div>
        <RoomTransferSchedulesTable requests={requests.filter(item => selectedStatus === 'all' || item.status === selectedStatus)} loading={loading} />
      </div>
    </Modal>
  </>;
}
