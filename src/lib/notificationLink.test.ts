import { describe, expect, it } from 'vitest';
import { notificationLink, parseLinkedSlots } from './notificationLink';

describe('notificationLink', () => {
  it('links department activity to each role\'s existing workspace', () => {
    expect(notificationLink('program_rooms_updated', 'secretary')).toBe('/secretary/program-rooms');
    expect(notificationLink('program_rooms_updated', 'director')).toBe('/director/program-rooms');
    expect(notificationLink('program_rooms_updated', 'program_head')).toBe('/program_head/facilities');
    expect(notificationLink('instructor_assignment_released', 'director')).toBe('/director/instructor-assignment');
    expect(notificationLink('schedule_attention_required', 'dean', { approval_stage: 'dean' })).toBe('/dean/schedules/approval');
    expect(notificationLink('schedule_attention_required', 'vpaa', { approval_stage: 'approved' })).toBe('/calendar');
  });
  it('routes a Director to its own office workspace like a Secretary', () => {
    expect(notificationLink('incoming_cross_department_courses', 'director')).toBe('/director/cross-department-assignments');
    expect(notificationLink('schedule_returned_by_dean', 'director')).toBe('/director/schedule-management');
    expect(notificationLink('instructor_assigned', 'director')).toBe('/director/instructor-assignment');
    expect(notificationLink('room_request_approved', 'director')).toBe('/director/room-requests');
    expect(notificationLink('room_recovery', 'director', { recovery_case_id: 3 })).toBe('/director/facilities?recovery=3');
    expect(notificationLink('room_transfer_approved', 'director', { plan_id: 'p1' })).toBe('/director/facilities?recovery=open&room_transfer=p1');
  });

  it('sends each role to its own page for the same notification', () => {
    expect(notificationLink('incoming_cross_department_courses', 'secretary')).toBe('/secretary/cross-department-assignments');
    expect(notificationLink('incoming_cross_department_courses', 'program_head')).toBe('/program_head/cross-department-assignments');
    expect(notificationLink('incoming_cross_department_courses', 'dean')).toBeUndefined();
    expect(notificationLink('incoming_cross_department_courses', 'secretary', { awaiting_vpaa_approval: true })).toBeUndefined();
    expect(notificationLink('incoming_cross_department_course', 'program_head', { awaiting_vpaa_approval: false })).toBe('/program_head/cross-department-assignments');
    expect(notificationLink('cross_department_instructors_released', 'secretary')).toBe('/secretary/cross-department-assignments');
    // Returned sections are the offering department's to staff again.
    expect(notificationLink('cross_department_sections_returned', 'secretary')).toBe('/secretary/instructor-assignment');
    expect(notificationLink('cross_department_sections_returned', 'program_head')).toBe('/program_head/instructor-assignment');
  });

  it('opens the approval queue for the stage that must act', () => {
    expect(notificationLink('schedule_submitted', 'dean')).toBe('/dean/schedules/approval');
    expect(notificationLink('schedule_submitted', 'secretary')).toBe('/secretary/schedules');
    expect(notificationLink('schedule_approved_by_dean', 'vpaa')).toBe('/schedules/approval');
    expect(notificationLink('schedule_approved_by_dean', 'dean')).toBe('/dean/schedules');
  });

  it('opens the Course Addition in the existing approval queue', () => {
    expect(notificationLink('schedule_amendment_submitted', 'dean', { schedule_amendment_id: 7 }))
      .toBe('/dean/schedules/approval?course_addition=7');
    expect(notificationLink('schedule_amendment_pending_vpaa', 'vpaa', { schedule_amendment_id: '7' }))
      .toBe('/schedules/approval?course_addition=7');
    expect(notificationLink('schedule_amendment_pending_vpaa', 'vpaa')).toBe('/schedules/approval?request_type=course_addition');
    expect(notificationLink('schedule_amendment_approved', 'secretary')).toBe('/secretary/schedule-management');
  });

  it('opens the offering department in Cross-Department for receiving-side staffing updates', () => {
    expect(notificationLink('instructor_assigned', 'program_head', { source_department_id: 7 }))
      .toBe('/program_head/cross-department-assignments?department=7');
    expect(notificationLink('instructor_assignment_released', 'secretary', { source_department_id: 4 }))
      .toBe('/secretary/cross-department-assignments?department=4');
    expect(notificationLink('instructor_assigned', 'program_head', { department_id: 7 }))
      .toBe('/program_head/instructor-assignment');
  });

  it('sends returned schedules back to the builder for schedulers', () => {
    expect(notificationLink('schedule_returned_by_dean', 'program_head')).toBe('/program_head/schedule-management');
    expect(notificationLink('schedule_returned_by_vpaa', 'vpaa')).toBe('/schedules/approval');
  });

  it('routes room requests to the requests page or VPAA facilities', () => {
    expect(notificationLink('room_request_approved', 'secretary')).toBe('/secretary/room-requests');
    expect(notificationLink('room_request_borrowed', 'vpaa')).toBe('/facilities');
    expect(notificationLink('room_request_approved', 'program_head')).toBe('/program_head/room-requests');
    expect(notificationLink('room_request_approved', 'dean')).toBeUndefined();
  });

  it.each(['room_request_approved', 'room_request_borrowed', 'room_request_rejected', 'room_request_revoked', 'room_request_returned'])(
    'links a Program Head decision (%s) to its request and academic period', (type) => {
      expect(notificationLink(type, 'program_head', { room_id: 105, room_request_id: 3 }, 7))
        .toBe('/program_head/room-requests?room=105&request=3&semester=7');
    },
  );

  it('points room request notifications at the borrowed room', () => {
    expect(notificationLink('room_request_submitted', 'secretary', { room_request_id: 3, room_id: 105 })).toBe('/secretary/room-requests?room=105');
    expect(notificationLink('room_request_borrowed', 'vpaa', { room_id: 105 })).toBe('/facilities?room=105');
    expect(notificationLink('schedule_submitted', 'dean', { room_id: 105 })).toBe('/dean/schedules/approval');
  });

  it('carries the requested slots so the timetable can highlight them', () => {
    const href = notificationLink('room_request_submitted', 'secretary', {
      room_id: 105,
      windows: [
        { day: 'Monday', start_time: '07:30:00', end_time: '10:30:00' },
        { day: 'Thursday', start_time: '13:00', end_time: '16:00' },
      ],
    });
    const params = new URLSearchParams(href?.split('?')[1]);
    expect(params.get('room')).toBe('105');
    expect(parseLinkedSlots(params.get('slots'))).toEqual([
      { day: 'Monday', start_time: '07:30', end_time: '10:30' },
      { day: 'Thursday', start_time: '13:00', end_time: '16:00' },
    ]);
    expect(parseLinkedSlots('garbage,Monday@7-9')).toEqual([]);
  });

  it('has no link for unknown types or roles', () => {
    expect(notificationLink('something_new', 'secretary')).toBeUndefined();
    expect(notificationLink('schedule_activity', '')).toBeUndefined();
  });

  it('links transfer notifications to the next approver and requester status', () => {
    expect(notificationLink('room_transfer_submitted', 'dean', { plan_id: 'plan-1' })).toBe('/dean/schedules/approval?room_transfer=plan-1#schedule-approval-list');
    expect(notificationLink('room_transfer_dean_approved', 'vpaa', { plan_id: 'plan-1' })).toBe('/schedules/approval?room_transfer=plan-1#schedule-approval-list');
    expect(notificationLink('room_transfer_submitted', 'vpaa')).toBeUndefined();
    expect(notificationLink('room_transfer_dean_approved', 'dean')).toBeUndefined();
    expect(notificationLink('room_transfer_approved', 'secretary', { plan_id: 'plan-1' })).toBe('/secretary/facilities?recovery=open&room_transfer=plan-1');
    expect(notificationLink('room_transfer_rejected', 'program_head', { plan_id: 'plan-2' })).toBe('/program_head/facilities?recovery=open&room_transfer=plan-2');
    expect(notificationLink('room_transfer_submitted', 'secretary')).toBeUndefined();
    expect(notificationLink('room_transfer_approved', 'dean', { plan_id: 'plan-3' })).toBe('/dean/schedules/approval?room_transfer=plan-3#schedule-approval-list');
    expect(notificationLink('room_transfer_rejected', 'dean', { plan_id: 'plan-4' })).toBe('/dean/schedules/approval?room_transfer=plan-4#schedule-approval-list');
  });
});
