import { useEffect, useState } from 'react';
import { useLiveRevision } from '../../hooks/useLiveRefresh';
import { useRoomGrants } from '../../hooks/useRoomGrants';
import api from '../../lib/api';
import { toMinutes, windowConflicts, type RoomRequestWindow } from '../../lib/roomRequests';
import { dayNameToIndex, formatTime12h, gridOpeningMinutes, slotCount, slotMinutes } from '../../lib/timeGrid';
import WeeklyTimetableGrid, { GRID_SLOT_HEIGHT_PX } from '../scheduling/WeeklyTimetableGrid';
import { TIMETABLE_BLOCK_BASE, TIMETABLE_BLOCK_META, TIMETABLE_BLOCK_STYLES, TIMETABLE_BLOCK_TITLE } from '../scheduling/timetableStyles';
import { ModalNotice } from '../ui/ModalForm';

interface TransferTimetableMeeting extends RoomRequestWindow {
  id: number;
  label: string;
}

interface RoomBooking extends RoomRequestWindow {
  id: number | null;
  label: string;
}

const blockStyle = {
  booking: `z-10 ${TIMETABLE_BLOCK_STYLES.occupied}`,
  loan: `z-[5] ${TIMETABLE_BLOCK_STYLES.borrowed}`,
  transfer: `z-20 ${TIMETABLE_BLOCK_STYLES.selected}`,
  conflict: `z-20 ${TIMETABLE_BLOCK_STYLES.invalid}`,
} as const;

export default function RoomReassignmentTimetable({ roomId, roomName, semesterId, transfers, blockedTransfers, previewConflicts, previewed }: {
  roomId: number;
  roomName: string;
  semesterId: number;
  transfers: TransferTimetableMeeting[];
  blockedTransfers: TransferTimetableMeeting[];
  previewConflicts: string[];
  previewed: boolean;
}) {
  const [bookings, setBookings] = useState<RoomBooking[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { grants, ready: grantsReady, error: grantsError, stale: grantsStale, retry: retryGrants } = useRoomGrants(roomId, semesterId);
  const live = useLiveRevision(['rooms', 'schedules', 'approvals', 'academic-period'], true);

  useEffect(() => {
    const controller = new AbortController();
    void api.get<RoomBooking[]>(`/room-recovery/rooms/${roomId}/occupancy`, {
      params: { semester_id: semesterId },
      signal: controller.signal,
    }).then(({ data }) => {
      if (controller.signal.aborted) return;
      setBookings(data);
      setFailed(false);
    }).catch(() => {
      if (controller.signal.aborted) return;
      setBookings(null);
      setFailed(true);
    });
    return () => controller.abort();
  }, [roomId, semesterId, attempt, live]);

  const occupied = (bookings ?? []).map((booking, index) => ({
    ...booking, id: booking.id ?? `occupied-${index}`, kind: 'booking' as const,
  }));
  const loans = grants.map((grant, index) => ({ ...grant, id: `loan-${index}`, kind: 'loan' as const }));
  const roomOccupancy = [...loans, ...occupied];
  const requested = [...transfers, ...blockedTransfers];
  const displayedIds = new Set(transfers.map(transfer => transfer.id));
  const conflicts = requested.flatMap(transfer => {
    const occupiedBy = windowConflicts(transfer, roomOccupancy).filter(block => Number(block.id) !== transfer.id);
    const otherTransfers = windowConflicts(transfer, displayedIds.has(transfer.id) ? transfers : requested)
      .filter(other => other.id !== transfer.id);
    const labels = [...new Set([...occupiedBy.map(block => block.label), ...otherTransfers.map(other => `${other.label} (transfer)`)])];
    return labels.length ? [{ transfer, labels }] : [];
  });
  const conflictingIds = new Set(conflicts.map(({ transfer }) => transfer.id));
  const blocks = [...roomOccupancy, ...transfers.map(transfer => ({
    ...transfer, id: `transfer-${transfer.id}`, kind: conflictingIds.has(transfer.id) ? 'conflict' as const : 'transfer' as const,
  }))];
  const transferLabel = previewed ? 'Proposed transfer' : 'Selected for transfer';
  const loading = bookings === null && !failed;
  const opening = gridOpeningMinutes();
  const step = slotMinutes();
  const slots = Math.max(slotCount(), ...blocks.map(block => Math.ceil((toMinutes(block.end_time) - opening) / step)));

  return (
    <div className="transfer-room-timetable" role="region" aria-label={`${roomName} timetable`} tabIndex={0} aria-busy={loading || !grantsReady}>
      {failed && (
        <ModalNotice tone="error" role="alert" className="m-3">
          Could not load the room timetable.{' '}
          <button type="button" className="font-bold underline" onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>Retry timetable</button>
        </ModalNotice>
      )}
      {(grantsError || grantsStale) && (
        <ModalNotice tone="warning" className="m-3">
          Room loan information is unavailable or out of date.{' '}
          <button type="button" className="font-bold underline" onClick={retryGrants}>Retry room loans</button>
        </ModalNotice>
      )}
      {(conflicts.length > 0 || previewConflicts.length > 0) && (
        <ModalNotice tone="error" role="alert" className="m-3">
          <p className="font-bold">Transfer conflict</p>
          <ul className="list-disc space-y-1 pl-4">
            {conflicts.map(({ transfer, labels }) => (
              <li key={transfer.id}>
                {transfer.label} ({transfer.day} {formatTime12h(transfer.start_time)}–{formatTime12h(transfer.end_time)}) overlaps {labels.join(', ')}.
              </li>
            ))}
            {previewConflicts.map(reason => <li key={reason}>{reason}</li>)}
          </ul>
        </ModalNotice>
      )}
      {!failed && (
        <>
          {transfers.length > 0 && (
            <div className="flex flex-wrap gap-3 px-3 py-2 text-xs font-semibold text-slate-700">
              <span className="flex items-center gap-2">
                <span aria-hidden="true" className={`h-3 w-3 rounded-sm ${TIMETABLE_BLOCK_STYLES.selected}`} />
                {transferLabel}
              </span>
              {transfers.some(transfer => conflictingIds.has(transfer.id)) && (
                <span className="flex items-center gap-2">
                  <span aria-hidden="true" className={`h-3 w-3 rounded-sm ${TIMETABLE_BLOCK_STYLES.invalid}`} />
                  Conflict
                </span>
              )}
            </div>
          )}
          {bookings && grantsReady && blocks.length === 0 && <p className="px-3 py-2 text-xs text-slate-600">No bookings are shown for this room.</p>}
          <WeeklyTimetableGrid minWidth={680} slotCount={slots} isLoading={loading}>
            {!loading && blocks.map(block => {
              const day = dayNameToIndex(block.day);
              const start = Math.max(0, toMinutes(block.start_time) - opening);
              const end = toMinutes(block.end_time) - opening;
              if (day < 0 || end <= start) return null;
              const first = Math.floor(start / step);
              const last = Math.ceil(end / step);
              const time = `${formatTime12h(block.start_time)}–${formatTime12h(block.end_time)}`;
              const highlighted = block.kind === 'transfer' || block.kind === 'conflict';
              const label = block.kind === 'conflict' ? 'Transfer conflict' : transferLabel;
              const description = `${highlighted ? `${label} · ` : ''}${block.label} · ${block.day} ${time}`;
              return (
                <div
                  key={block.id}
                  role={highlighted ? 'group' : undefined}
                  aria-label={highlighted ? description : undefined}
                  title={description}
                  className={`${TIMETABLE_BLOCK_BASE} ${blockStyle[block.kind]} px-1.5 py-0.5`}
                  style={{
                    gridColumn: day + 2,
                    gridRow: `${first + 2} / ${last + 2}`,
                    marginTop: (start / step - first) * GRID_SLOT_HEIGHT_PX,
                    marginBottom: (last - end / step) * GRID_SLOT_HEIGHT_PX,
                  }}
                >
                  <span className={`block truncate ${TIMETABLE_BLOCK_TITLE}`}>{block.label}</span>
                  <span className={`block truncate ${TIMETABLE_BLOCK_META}`}>{time}</span>
                </div>
              );
            })}
          </WeeklyTimetableGrid>
        </>
      )}
    </div>
  );
}
