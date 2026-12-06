import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import { getRecovery, recoveryError, recoveryLink, type RecoveryData } from '../../lib/roomRecovery';
import { useLiveRevision } from '../../hooks/useLiveRefresh';
import { buttonClass } from '../ui/buttonStyles';

export default function RoomRecoveryAlerts({ compact = false, onReview }: { compact?: boolean; onReview?: () => void } = {}) {
  const [result, setResult] = useState<{ periodRevision: number; data: RecoveryData } | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const live = useLiveRevision(['rooms', 'schedules', 'notifications']);
  const periodRevision = useLiveRevision(['settings'], true);
  useEffect(() => {
    const poll = () => setRefresh(value => value + 1);
    const timer = window.setInterval(poll, 60000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    getRecovery(undefined, controller.signal).then(({ data }) => { if (!controller.signal.aborted) { setResult({ data, periodRevision }); setError(''); } })
      .catch(error => { if (!controller.signal.aborted) setError(recoveryError(error)); });
    return () => controller.abort();
  }, [refresh, live, periodRevision]);
  const data = result?.periodRevision === periodRevision ? result.data : null;
  const needsAttention = data && (data.cases.length > 0 || (data.pending_count ?? 0) > 0);
  const retry = error && (
    <p role="alert" className="mt-2 text-sm text-red-700">
      {error} <button type="button" onClick={() => setRefresh(v => v + 1)} className="underline">Retry</button>
    </p>
  );
  if (compact) {
    return <>
      {retry}
      {needsAttention && (
        <section className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-[#F5A623]/40 bg-white px-3 py-2 sm:px-4" aria-label="Room and Laboratory Alerts">
          <h2 className="flex min-w-0 items-center gap-2 text-sm font-semibold leading-5 text-[#5A1220]">
            <AlertTriangle size={18} className="shrink-0 text-amber-700" aria-hidden="true" />
            Room and Laboratory Alerts
          </h2>
          <Link to={recoveryLink(undefined, data.semester_id)} className={buttonClass({ variant: 'secondary' })}>
            View All <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </section>
      )}
    </>;
  }
  if (onReview) {
    const count = data?.pending_count ?? new Set(data?.cases.flatMap(item => item.schedule_ids)).size;
    return <>
      {retry}
      {needsAttention && (
        <button
          type="button"
          onClick={onReview}
          aria-haspopup="dialog"
          aria-label={`Room and Laboratory Alerts, ${count} ${count === 1 ? 'meeting needs' : 'meetings need'} attention`}
          className={buttonClass({ variant: 'secondary' })}
        >
          <AlertTriangle size={15} className="text-amber-600" aria-hidden="true" />
          Room and Laboratory Alerts
          <span aria-hidden="true" className="min-w-5 rounded-full bg-amber-100 px-1.5 py-0.5 text-center text-[11px] font-bold tabular-nums text-amber-900">
            {count}
          </span>
        </button>
      )}
    </>;
  }
  return <>
    {retry}
    {needsAttention && <section className="rounded-xl border border-amber-200 bg-white p-4" aria-label="Room and Laboratory Alerts">
      <div className="flex items-center gap-2 font-semibold text-slate-800"><AlertTriangle size={18} className="text-amber-600" />Room and Laboratory Alerts</div>
      <div className="mt-3 space-y-3">
      {data.cases.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-amber-50 p-3">
        <div><p className="text-sm font-semibold">{item.room_code}: {item.meeting_count} meeting(s) need attention</p><p className="text-xs text-slate-600">{item.semester_label} · {item.reason}</p></div>
        <Link className="inline-flex items-center gap-1 text-sm font-semibold text-primary underline" to={recoveryLink(item.id, item.semester_id)}>Review affected schedules <ArrowRight size={15} /></Link>
      </div>)}
      {data.cases.length === 0 && <p className="text-sm text-slate-600">{data.pending_count} meeting(s) need attention. <Link to={recoveryLink(undefined, data.semester_id)} className="font-semibold text-primary underline">Review room schedule reassignments</Link></p>}
      {/* Room TBA classes have no closure incident, so they are listed even when incidents are shown above. */}
      {data.cases.length > 0 && (data.room_tba_count ?? 0) > 0 && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-amber-50 p-3">
        <div><p className="text-sm font-semibold">Room TBA: {data.room_tba_count} meeting(s) need a room</p><p className="text-xs text-slate-600">On-site classes scheduled without a room</p></div>
        <Link className="inline-flex items-center gap-1 text-sm font-semibold text-primary underline" to={recoveryLink(undefined, data.semester_id)}>Assign rooms <ArrowRight size={15} /></Link>
      </div>}
      {data.new_rooms.length > 0 && <p className="text-sm text-slate-600">Recently added rooms: {data.new_rooms.map(room => room.room_code).join(', ')}. <Link to={recoveryLink(undefined, data.semester_id)} className="font-semibold text-primary underline">Explore relocation</Link></p>}
      </div>
    </section>}
  </>;
}
