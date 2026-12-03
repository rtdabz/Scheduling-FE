import { useEffect, useState } from 'react';
import { useLiveRevision } from './useLiveRefresh';
import { hasStoredCapability } from '../lib/storedUser';
import { fetchRoomOccupancy, type RoomOccupancyBlock } from '../lib/roomRequests';

export interface RoomGrantsState {
  grants: RoomOccupancyBlock[];
  /** True once grants are known, or once loading them has failed. */
  ready: boolean;
  /** The first load failed: no grant data is known for this room. */
  error: boolean;
  /** A refresh failed: the grants shown are from an earlier load. */
  stale: boolean;
  retry: () => void;
}

export function useRoomGrants(roomId: number | null, semesterId: number | null): RoomGrantsState {
  const [snapshot, setSnapshot] = useState<{ key: string; grants: RoomOccupancyBlock[] } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const liveRevision = useLiveRevision(['rooms', 'schedules', 'settings']);
  const canSeeGrants = hasStoredCapability(['room.request', 'room.review_requests', 'schedule.create']);
  const key = canSeeGrants && roomId !== null && semesterId !== null ? `${semesterId}:${roomId}` : null;

  useEffect(() => {
    if (key === null || roomId === null || semesterId === null) return;
    let active = true;
    fetchRoomOccupancy(roomId, semesterId)
      .then((data) => {
        if (!active) return;
        if (Number(data.semester?.id) !== semesterId) throw new Error('Room grants belong to a different semester');
        setSnapshot({ key, grants: data.occupied.filter((block) => block.kind === 'grant') });
        setFailedKey((current) => (current === key ? null : current));
      })
      .catch(() => { if (active) setFailedKey(key); });
    return () => { active = false; };
  }, [roomId, semesterId, key, liveRevision, attempt]);

  const cached = key === snapshot?.key ? snapshot.grants : undefined;
  const failed = key !== null && failedKey === key;
  return {
    grants: cached ?? EMPTY,
    ready: key === null || cached !== undefined || failed,
    error: failed && cached === undefined,
    stale: failed && cached !== undefined,
    retry: () => setAttempt((value) => value + 1),
  };
}

const EMPTY: RoomOccupancyBlock[] = [];
