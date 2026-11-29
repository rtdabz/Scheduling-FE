import { describe, expect, it } from 'vitest';
import {
  buildUnresolvedFailureRecords,
  classifyRecoveryFailure,
  roomTransferChangeLabel,
  roomTransferSessionType,
  summarizeFailureRecords,
  type RecoveryMeeting,
  type RoomTransferRequest,
} from './roomRecovery';

type Change = RoomTransferRequest['changes'][number];

const change = (overrides: Partial<Change> = {}): Change => ({
  schedule_id: 1, mode: 'on-site', course: 'SCI101', section: 'A',
  before: { room: 'Lab 1', day: 'Monday', start_time: '08:00:00', end_time: '09:00:00' },
  after: { room: 'Lab 1', day: 'Monday', start_time: '08:00', end_time: '09:00' },
  ...overrides,
});

describe('roomTransferChangeLabel', () => {
  it('names what changed between the stored placements', () => {
    expect(roomTransferChangeLabel(change({ after: { room: 'Lab 2', day: 'Monday', start_time: '08:00', end_time: '09:00' } }))).toBe('Room changed');
    expect(roomTransferChangeLabel(change({ after: { room: 'Lab 1', day: 'Tuesday', start_time: '08:00', end_time: '09:00' } }))).toBe('Time changed');
    expect(roomTransferChangeLabel(change({ after: { room: 'Lab 2', day: 'Monday', start_time: '10:00', end_time: '11:00' } }))).toBe('Room changed · Time changed');
    expect(roomTransferChangeLabel(change())).toBe('Unchanged');
  });

  it('tells an unchanged linked online session apart from a moved one', () => {
    const online = { mode: 'online', before: { room: 'Online', day: 'Monday', start_time: '13:00', end_time: '14:00' } };
    expect(roomTransferChangeLabel(change({ ...online, after: { ...online.before } }))).toBe('Linked online session — unchanged');
    expect(roomTransferChangeLabel(change({ ...online, after: { ...online.before, start_time: '15:00', end_time: '16:00' } }))).toBe('Linked online session — time changed');
  });
});

describe('roomTransferSessionType', () => {
  it('reads the stored meeting type and delivery mode without guessing', () => {
    const laboratory = { meeting_type: 'laboratory' } as NonNullable<Change['preview_schedule']>;
    expect(roomTransferSessionType(change({ preview_schedule: laboratory }))).toBe('Laboratory · On-site');
    expect(roomTransferSessionType(change({ mode: 'online' }))).toBe('Online');
    expect(roomTransferSessionType(change({ mode: undefined }))).toBe('Not recorded');
  });
});

describe('classifyRecoveryFailure', () => {
  it('distinguishes room availability, room type, capacity, instructor conflicts, and scheduling restrictions', () => {
    expect(classifyRecoveryFailure('no_eligible_rooms', 'No rooms open').category).toBe('room_availability');
    expect(classifyRecoveryFailure('room_type_match', 'Requires a lab').category).toBe('room_type');
    expect(classifyRecoveryFailure('room_capacity_exceeded', 'Room too small').category).toBe('capacity');
    expect(classifyRecoveryFailure('faculty_conflict', 'Instructor busy').category).toBe('instructor_conflict');
    expect(classifyRecoveryFailure('revision_required', 'Needs revision')).toEqual({
      category: 'scheduling_restriction',
      label: 'Scheduling restriction',
      detailLabel: 'Revision required',
    });
  });

  it('classifies plain-text reasons cleanly when reason_code is absent', () => {
    expect(classifyRecoveryFailure(undefined, 'No available room fits this slot.').category).toBe('room_availability');
    expect(classifyRecoveryFailure(undefined, 'No suitable replacement was verified within the search limit.').category).toBe('room_availability');
    expect(classifyRecoveryFailure(undefined, 'No suitable replacement was verified within the search limit.').detailLabel).toBe('Search limit');
    expect(classifyRecoveryFailure(undefined, 'Requires a laboratory room.').category).toBe('room_type');
    expect(classifyRecoveryFailure(undefined, 'Exceeds room capacity limit.').category).toBe('capacity');
    expect(classifyRecoveryFailure(undefined, 'Instructor has another class at this time.').category).toBe('instructor_conflict');
    expect(classifyRecoveryFailure(undefined, 'Sunday classes are disabled for this department.').category).toBe('scheduling_restriction');
  });
});

describe('buildUnresolvedFailureRecords & summarizeFailureRecords', () => {
  const meetings: Record<number, RecoveryMeeting> = {
    1: { id: 1, course: 'IT 115', section: 'BSIT 2F', room: 'Lab 1', day: 'Monday', start_time: '08:00', end_time: '10:00', mode: 'on-site' },
    2: { id: 2, course: 'IT 115', section: 'BSIT 2F', room: 'Online', day: 'Wednesday', start_time: '13:00', end_time: '14:00', mode: 'online' },
    3: { id: 3, course: 'IT 116', section: 'BSIT 2F', room: 'Room TBA', day: 'Tuesday', start_time: '10:00', end_time: '12:00', mode: 'on-site' },
  };

  it('keeps linked meetings of one class together while separating unrelated classes', () => {
    const records = buildUnresolvedFailureRecords(
      [
        {
          schedule_ids: [1, 2, 3],
          reason: 'No suitable replacement was verified within the search limit.',
          reason_code: 'search_limit_reached',
        },
        { schedule_ids: [999], reason: 'Missing metadata class restriction', reason_code: 'revision_required' },
      ],
      id => meetings[id],
    );

    expect(records).toHaveLength(3);
    expect(records[0].course).toBe('IT 115');
    expect(records[0].meetings).toHaveLength(2);
    expect(records[0].filterBucket).toBe('room_availability');
    expect(records[1].course).toBe('IT 116');
    expect(records[1].meetings).toHaveLength(1);
    expect(records[2].course).toBe('Selected schedule');
    expect(records[2].filterBucket).toBe('scheduling_restriction');

    expect(summarizeFailureRecords(records)).toEqual({
      total: 3,
      roomAvailability: 2,
      schedulingRestrictions: 1,
    });
  });
});
