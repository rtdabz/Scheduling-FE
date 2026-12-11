import { scopeDemoKey } from '../../lib/demoAccess';
import type { RecoveryPlan, RecoveryRoom, RecoverySchedule } from '../../lib/roomRecovery';

export interface RoomReassignmentDraft {
  selected: number[];
  roomPickerOpen: boolean;
  destinationRoomId: number | null;
  plan: RecoveryPlan | null;
  groups: string[];
}

export const emptyRoomReassignmentDraft: RoomReassignmentDraft = {
  selected: [], roomPickerOpen: false, destinationRoomId: null, plan: null, groups: [],
};

export function readRoomReassignmentDraft(key: string): RoomReassignmentDraft | null {
  try {
    const raw = window.sessionStorage.getItem(scopeDemoKey(key));
    if (!raw) return null;

    const draft = JSON.parse(raw) as RoomReassignmentDraft | null;
    if (!draft || !Array.isArray(draft.selected) || !Array.isArray(draft.groups) || typeof draft.roomPickerOpen !== 'boolean') return null;
    if (draft.plan !== null && (!draft.plan?.plan_id || !Array.isArray(draft.plan.groups) || !Array.isArray(draft.plan.unresolved))) return null;
    return draft;
  } catch {
    return null;
  }
}

export function writeRoomReassignmentDraft(key: string, draft: RoomReassignmentDraft | null) {
  try {
    const storageKey = scopeDemoKey(key);
    if (draft) window.sessionStorage.setItem(storageKey, JSON.stringify(draft));
    else window.sessionStorage.removeItem(storageKey);
  } catch {
    // The workspace still works in memory when browser storage is unavailable.
  }
}

export const requiredReassignmentRoomType = (schedule: RecoverySchedule) => schedule.required_room_type ?? schedule.meeting_type;

export function reassignmentRoomOptions(rooms: RecoveryRoom[], schedules: RecoverySchedule[]) {
  const departmentId = schedules[0]?.department_id;
  const departmentRooms = departmentId != null && schedules.every(row => row.department_id === departmentId)
    ? rooms.filter(room => room.department_id === departmentId && room.status === 'available')
    : [];
  const compatibleRoomIds = new Set(departmentRooms
    .filter(room => schedules.every(schedule => requiredReassignmentRoomType(schedule) === room.room_type))
    .map(room => room.id));
  return { departmentRooms, compatibleRoomIds };
}

export function matchesCurrentReassignmentData(plan: RecoveryPlan, rooms: RecoveryRoom[], schedules: RecoverySchedule[]) {
  const currentSchedules = new Map(schedules.map(row => [row.id, row]));
  const availableRooms = new Map(rooms.filter(room => room.status === 'available').map(room => [room.id, room]));
  const matchedTypes = new Map(plan.room_matches?.map(room => [room.id, room.room_type]));
  const meetingsMatch = (plan.meetings ?? []).every(previous => {
    const current = currentSchedules.get(previous.id);
    // The recovery list omits regular online meetings, which can be linked to a reassignment.
    if (!current) return previous.mode === 'online' && !previous.temporarily_online;
    const sameRoom = previous.room_id === undefined || current.room_id === undefined
      ? current.room === previous.room
      : current.room_id === previous.room_id && current.displaced_room_id === previous.displaced_room_id;
    return !current.pending_transfer_id && current.can_reassign !== false && sameRoom
      && current.day === previous.day && current.start_time === previous.start_time && current.end_time === previous.end_time;
  });
  return meetingsMatch && plan.groups.every(group => group.after.every(row => {
    if (row.room_id === null || group.before.some(before => before.id === row.id && before.room_id === row.room_id)) return true;
    const room = availableRooms.get(row.room_id);
    return room !== undefined && (!matchedTypes.has(room.id) || matchedTypes.get(room.id) === room.room_type);
  }));
}

export function refreshRecommendationRooms(plan: RecoveryPlan, rooms: RecoveryRoom[]): RecoveryPlan {
  const current = new Map(rooms.map(room => [room.id, room]));
  const roomCodes = { ...plan.room_codes };
  for (const room of rooms) {
    if (Object.hasOwn(roomCodes, room.id)) roomCodes[room.id] = room.room_code;
  }
  const roomMatches = plan.room_matches?.flatMap(match => {
    const room = current.get(match.id);
    return room?.status === 'available' && room.room_type === match.room_type ? [room] : [];
  });
  return { ...plan, room_codes: roomCodes, room_matches: roomMatches };
}
