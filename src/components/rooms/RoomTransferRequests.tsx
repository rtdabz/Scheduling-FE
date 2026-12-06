import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../lib/api';
import { isLinkedOnlineSession, recoveryError, roomTransferChangeLabel, roomTransferClassLabel, roomTransferDetailChanges, roomTransferMovedCount, roomTransferSessionType, ROOM_TRANSFER_STATUS_LABELS, type RoomTransferPlacement, type RoomTransferRequest } from '../../lib/roomRecovery';
import { formatTime12h } from '../../lib/timeGrid';
import { publishLiveTopics } from '../../lib/liveUpdates';
import { useLiveRevision } from '../../hooks/useLiveRefresh';
import ConfirmModal from '../ui/ConfirmModal';
import Modal from '../ui/Modal';
import { ModalButton } from '../ui/ModalForm';
import ScheduleApprovalPreviewModal from '../scheduling/ScheduleApprovalPreviewModal';
import ScheduleChangesModal from '../scheduling/ScheduleChangesModal';
import ScheduleRejectionModal from '../scheduling/ScheduleRejectionModal';
import RoomTransferChangesSummary from './RoomTransferChangesSummary';
import RoomTransferReviewTimetable from './RoomTransferReviewTimetable';
import { roomTransferPreview } from '../../lib/roomTransferPreview';

const meetingTime = (row: RoomTransferPlacement) => `${row.day} ${formatTime12h(row.start_time)}–${formatTime12h(row.end_time)}`;
const placement = (row: RoomTransferPlacement) => `${row.room} · ${meetingTime(row)}`;

type TransferDecision = 'approve' | 'reject';

export default function RoomTransferRequests({ transfers, stage, onClose, onReviewed, readOnly = false }: {
  transfers?: RoomTransferRequest[]; stage?: 'dean'; onClose?: () => void;
  onReviewed?: (requestId: string, action: TransferDecision) => void; readOnly?: boolean;
}) {
  const review = stage !== undefined;
  const [result, setResult] = useState<{ periodRevision: number; requests: RoomTransferRequest[] } | null>(null);
  const [loading, setLoading] = useState(transfers === undefined);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [decision, setDecision] = useState<{ request: RoomTransferRequest; action: TransferDecision } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const details = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [params] = useSearchParams();
  const live = useLiveRevision(['approvals', 'rooms']);
  const periodRevision = useLiveRevision(['settings'], true);
  useEffect(() => {
    if (transfers !== undefined) return;
    const controller = new AbortController();
    void api.get<{ transfers: RoomTransferRequest[] }>('/room-recovery/transfers', { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) { setResult({ periodRevision, requests: data.transfers ?? [] }); setError(''); } })
      .catch(error => { if (!controller.signal.aborted) setError(recoveryError(error)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [transfers, refresh, live, periodRevision]);
  const items = transfers ?? (result?.periodRevision === periodRevision ? result.requests : []);
  const selectedRequest = items[0];
  const printInput = useMemo(() => selectedRequest ? roomTransferPreview(selectedRequest) : null, [selectedRequest]);
  const detailRows = useMemo(() => selectedRequest ? roomTransferDetailChanges(selectedRequest).map(change => ({
    key: String(change.schedule_id), section: change.section, change: roomTransferChangeLabel(change), classLabel: change.course,
    sessionType: roomTransferSessionType(change), before: placement(change.before), after: placement(change.after),
    beforePlacement: { room: change.before.room, time: meetingTime(change.before) },
    afterPlacement: { room: change.after.room, time: meetingTime(change.after) },
    roomChanged: !isLinkedOnlineSession(change) && change.before.room !== change.after.room, timeChanged: meetingTime(change.before) !== meetingTime(change.after),
  })) : [], [selectedRequest]);
  useEffect(() => {
    if (!onClose) return;
    const previous = document.activeElement;
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, [onClose]);
  useEffect(() => {
    if (!onClose) return;
    const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]');
    const childOpen = decision !== null || detailsOpen || printOpen;
    const dialog = childOpen ? dialogs[dialogs.length - 1] : details.current?.closest<HTMLElement>('[role="dialog"]');
    const controls = () => Array.from(dialog?.querySelectorAll<HTMLElement>('button:not(:disabled), select, textarea:not(:disabled), iframe, [tabindex="0"]') ?? []);
    const timer = window.setTimeout(() => {
      const target = !childOpen && returnFocus.current?.isConnected ? returnFocus.current : controls()[0];
      target?.focus();
    }, 0);
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const elements = controls(); const first = elements[0]; const last = elements[elements.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog?.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !dialog?.contains(document.activeElement))) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', trap);
    return () => {
      window.clearTimeout(timer); document.removeEventListener('keydown', trap);
    };
  }, [onClose, decision, detailsOpen, printOpen]);
  const decide = async () => {
    if (!review || !decision || busy || readOnly || !items.some(item => item.id === decision.request.id && item.status === 'pending_dean')) return;
    if (decision.action === 'reject' && !reason.trim()) { setError('A rejection reason is required.'); return; }
    setBusy(true); setError('');
    try {
      const { data } = await api.post<{ message: string }>(`/room-recovery/plans/${decision.request.id}/${decision.action}`,
        decision.action === 'reject' ? { reason: reason.trim() } : {});
      setMessage(data.message); setDecision(null); setRefresh(value => value + 1);
      publishLiveTopics(['approvals', 'schedules', 'rooms', 'notifications', 'settings']);
      onReviewed?.(decision.request.id, decision.action);
    } catch (error) { setError(recoveryError(error)); }
    finally { setBusy(false); }
  };
  const cancelDecision = () => { if (!busy) { setDecision(null); setError(''); } };
  const sundayNotice = decision?.request.enables_sunday
    ? ` This transfer moves classes to Sunday, so final approval also enables Sunday classes for ${decision.request.department}.` : '';
  const confirmation = <>
    <ConfirmModal isOpen={!readOnly && items.length > 0 && decision?.action === 'approve'} title="Approve room schedule reassignment"
      message={'Approve this room schedule reassignment and apply the schedule changes?' + sundayNotice}
      confirmLabel="Approve transfer" variant="maroon" onConfirm={decide} onCancel={cancelDecision} isConfirming={busy}>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </ConfirmModal>
    <ScheduleRejectionModal open={!readOnly && items.length > 0 && decision?.action === 'reject'} title="Reject room schedule reassignment"
      description="Reject this request and retain the original schedules?" reasonLabel="Rejection reason"
      reason={reason} error={error} isSubmitting={busy} maxLength={1000} closeOnEscape
      confirmLabel="Reject transfer" submittingLabel="Rejecting..." onReasonChange={value => { setReason(value); setError(''); }}
      onClose={cancelDecision} onConfirm={() => { void decide(); }} />
  </>;
  const dialogInert = decision !== null || detailsOpen || printOpen;
  const detailsAction = <button ref={details} type="button" aria-haspopup="dialog" onClick={event => { returnFocus.current = event.currentTarget; setDetailsOpen(true); }}
    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">View Details</button>;
  const startDecision = (request: RoomTransferRequest, action: TransferDecision) => {
    setDecision({ request, action });
    setReason('');
    setError('');
  };

  if (review && onClose && selectedRequest) return <>
    {selectedRequest.status === 'pending_dean' ? (
      <Modal isOpen title="Room Schedule Reassignment Details" description="Weekly schedule and proposed room assignments"
        size="full" className="h-[95dvh]" bodyClassName="flex flex-col" inert={dialogInert}
        onClose={onClose} closeOnOverlayClick={false} closeLabel="Close preview" headerActions={detailsAction}
        footer={!readOnly && <>
          <ModalButton variant="dangerOutline" onClick={() => startDecision(selectedRequest, 'reject')}>Reject</ModalButton>
          <ModalButton variant="primary" onClick={() => startDecision(selectedRequest, 'approve')}>Approve</ModalButton>
        </>}>
        <div className="flex min-h-0 flex-1 flex-col p-3 sm:p-6">
          <RoomTransferReviewTimetable request={selectedRequest} onPrint={printInput ? () => {
            returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            setPrintOpen(true);
          } : undefined} />
        </div>
      </Modal>
    ) : (
      <ScheduleApprovalPreviewModal open title="Room Schedule Reassignment Details" printInput={printInput}
        canAct={false} inert={dialogInert} closeOnEscape onClose={onClose}
        emptyMessage="The schedule preview is unavailable. View Details to review every recorded change." headerActions={detailsAction} />
    )}
    {printOpen && <ScheduleApprovalPreviewModal open title="Proposed Section Timetable" printInput={printInput}
      canAct={false} closeOnEscape onClose={() => setPrintOpen(false)} />}
    <ScheduleChangesModal data={detailRows} isOpen={detailsOpen} onClose={() => setDetailsOpen(false)}
      title="Room schedule reassignment changes" description="Every meeting in this request, with its original and proposed room, day, and time as recorded."
      summary={selectedRequest && <RoomTransferChangesSummary request={selectedRequest} />} beforeHeader="Original" afterHeader="Proposed" />
    {confirmation}
  </>;
  if (!review && items.length === 0) return null;
  return <section id="room-transfers" aria-label="Room schedule reassignment requests" className="mb-4 rounded-xl border border-slate-200 bg-white p-4">
    <h2 className="text-base font-bold text-slate-900">Room schedule reassignment requests</h2>
    <p className="mt-1 text-sm text-slate-600">The Dean approves room schedule reassignment requests. Room availability is checked again before changes are applied.</p>
    {loading && <p role="status" className="mt-3 text-sm">Loading room schedule reassignment requests…</p>}
    {message && <p role="status" className="mt-3 text-sm text-emerald-800">{message}</p>}
    {error && !decision && <p role="alert" className="mt-3 text-sm text-red-700">{error} <button type="button" onClick={() => setRefresh(value => value + 1)} className="font-semibold underline">Retry</button></p>}
    {!loading && !error && items.length === 0 && <p className="mt-3 text-sm text-slate-500">No room schedule reassignment requests.</p>}
    {(['pending_dean', 'approved', 'applied', 'rejected_by_dean', 'rejected_by_vpaa'] as const).flatMap(status => items.filter(item => item.status === status)).map(item => <details key={item.id} open={params.get('room_transfer') === item.id || (review && item.status === 'pending_dean')} className="mt-3 rounded-lg border border-slate-200 p-3">
      <summary className="cursor-pointer text-sm font-semibold">{ROOM_TRANSFER_STATUS_LABELS[item.status]} · {item.department} · {item.semester_label} · {roomTransferMovedCount(item)} meeting(s)</summary>
      <p className="mt-2 text-xs text-slate-500">Submitted by {item.submitted_by} · {new Date(item.submitted_at).toLocaleString()}</p>
      <ul className="mt-2 space-y-2 text-sm">{roomTransferDetailChanges(item).map(change => <li key={change.schedule_id}>
        <p className="font-semibold">{roomTransferClassLabel(change)}</p>
        <p className="text-slate-500">Original: {placement(change.before)}</p>
        <p>Proposed: {placement(change.after)}</p>
      </li>)}</ul>
      {item.enables_sunday && <p className="mt-2 text-sm text-amber-900">Final approval also enables Sunday classes for {item.department}.</p>}
      {item.rejection_reason && <p className="mt-2 text-sm text-red-800">Rejection reason: {item.rejection_reason}</p>}
      {review && !readOnly && item.status === 'pending_dean' && <div className="mt-3 flex gap-2">
        {(['approve', 'reject'] as const).map(action => <button key={action} type="button" disabled={busy} onClick={() => startDecision(item, action)} className="rounded-lg border border-primary px-4 py-2 text-sm font-semibold text-primary disabled:opacity-50">{action === 'approve' ? 'Approve' : 'Reject'}</button>)}
      </div>}
    </details>)}
    {confirmation}
  </section>;
}
