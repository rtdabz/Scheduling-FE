import { useEffect, useState } from 'react';
import RoomPeriodSelect from '../../components/rooms/RoomPeriodSelect';
import api from '../../lib/api';
import { apiErrorMessage } from '../../lib/apiError';
import { fetchRoomRequests, type RoomRequest, type RoomRequestSemester } from '../../lib/roomRequests';
import { RequestPreviewModal, RequestsModal } from './RoomRequestModals';

export default function RoomRequestHistory({ departmentId, initialPeriodId = null, initialRequestId = null, onClose }: {
  departmentId: number | null;
  initialPeriodId?: number | null;
  initialRequestId?: number | null;
  onClose: () => void;
}) {
  const [periods, setPeriods] = useState<RoomRequestSemester[] | null>(null);
  const [periodId, setPeriodId] = useState(initialPeriodId);
  const [linkedRequestId, setLinkedRequestId] = useState(initialRequestId);
  const [result, setResult] = useState<{ periodId: number; requests: RoomRequest[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<RoomRequest | null>(null);
  const [attempt, setAttempt] = useState(0);
  const periodAvailable = periods?.some(period => period.id === periodId) ?? false;
  const requests = result !== null && result.periodId === periodId ? result.requests : [];
  const displayedRequest = preview ?? requests.find(request => request.id === linkedRequestId);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const { data } = await api.get<RoomRequestSemester[]>('/room-requests/periods', { signal: controller.signal });
        if (!controller.signal.aborted) setPeriods(data.filter(period => !period.is_active));
      } catch (failure) {
        if (!controller.signal.aborted) setError(apiErrorMessage(failure, 'Room request history could not be loaded.'));
      }
    };
    void load();
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    if (periodId === null || !periodAvailable) return;
    const controller = new AbortController();
    const load = async () => {
      try {
        const requests = await fetchRoomRequests({ semester_id: periodId }, controller.signal);
        if (!controller.signal.aborted) setResult({ periodId, requests });
      } catch (failure) {
        if (!controller.signal.aborted) setError(apiErrorMessage(failure, 'Room request history could not be loaded.'));
      }
    };
    void load();
    return () => controller.abort();
  }, [periodId, periodAvailable, attempt]);

  return <>
    <RequestsModal
      requests={requests}
      status={error ? 'error' : periods === null || (periodAvailable && result?.periodId !== periodId) ? 'loading' : 'ready'}
      errorMessage={error}
      departmentId={departmentId}
      onRetry={() => { setError(null); setAttempt(value => value + 1); }}
      onClose={onClose}
      onPreview={setPreview}
      readOnly
      controls={periods && <>
        {periodId !== null && !periodAvailable && <p className="mb-2 text-sm text-muted">The linked academic period is unavailable.</p>}
        {periodAvailable && result?.periodId === periodId && linkedRequestId !== null && !displayedRequest
          && <p className="mb-2 text-sm text-muted">The linked room request is unavailable.</p>}
        <RoomPeriodSelect periods={periods} value={periodAvailable ? periodId : null} onChange={id => {
          setPeriodId(id);
          setLinkedRequestId(null);
          setPreview(null);
          setError(null);
          setResult(null);
        }} />
      </>}
    />
    {displayedRequest && <RequestPreviewModal request={displayedRequest} departmentId={departmentId} onClose={() => {
      setPreview(null);
      setLinkedRequestId(null);
    }} readOnly />}
  </>;
}
