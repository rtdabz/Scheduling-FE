import { useEffect, useState } from 'react';
import { getRecovery, recoveryError, type RecoveryData } from '../../lib/roomRecovery';
import Modal from '../ui/Modal';
import RoomPeriodSelect from './RoomPeriodSelect';
import RoomTransferRequests from './RoomTransferRequests';

export default function RoomReassignmentHistory({ onClose }: { onClose: () => void }) {
  const [periods, setPeriods] = useState<RecoveryData['semesters']>([]);
  const [periodId, setPeriodId] = useState<number | null>(null);
  const [result, setResult] = useState<{ periodId: number | null; data: RecoveryData } | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    getRecovery(periodId ?? undefined, controller.signal)
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setPeriods(data.semesters.filter(period => !period.is_active));
        setResult({ periodId, data });
      })
      .catch(failure => { if (!controller.signal.aborted) setError(recoveryError(failure)); });
    return () => controller.abort();
  }, [periodId, attempt]);

  const data = periodId !== null && result?.periodId === periodId && result.data.semester_id === periodId
    ? result.data : null;

  return (
    <Modal isOpen onClose={onClose} title="Room Reassignment History" size="lg">
      <div className="space-y-4 p-5">
        <RoomPeriodSelect periods={periods} value={periodId} onChange={id => { setPeriodId(id); setResult(null); setError(''); }} />
        {error
          ? <p role="alert" className="text-sm text-red-700">{error} <button type="button" className="underline" onClick={() => { setError(''); setAttempt(value => value + 1); }}>Retry</button></p>
          : result === null && <p role="status" className="text-sm text-slate-600">Loading room reassignment history…</p>}
        {data && <>
          {data.cases.length > 0 && (
            <section aria-label="Room recovery incidents">
              <h3 className="text-sm font-semibold">Room recovery incidents</h3>
              <ul className="mt-2 space-y-2 text-sm text-slate-700">
                {data.cases.map(item => <li key={item.id}><strong>{item.room_code}</strong> · {item.meeting_count} meeting(s) · {item.reason}</li>)}
              </ul>
            </section>
          )}
          <RoomTransferRequests transfers={data.transfers ?? []} />
          {!data.cases.length && !data.transfers?.length && <p className="text-sm text-slate-600">No room reassignment records for this period.</p>}
        </>}
      </div>
    </Modal>
  );
}
