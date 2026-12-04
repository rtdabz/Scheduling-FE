import { isDepartmentOfficeRole, reassignsRoomSchedulesFromFacilities } from './roles';

type Role = 'vpaa' | 'dean' | 'secretary' | 'director' | 'program_head';

/** The department office (Secretary or Director) and the Program Head reassign room schedules from Facilities. */
export const roomReassignmentPage = (role: string) => reassignsRoomSchedulesFromFacilities(role) ? `/${role}/facilities` : `/${role}/schedule-management`;

const isDepartmentScheduler = (role: Role): boolean => isDepartmentOfficeRole(role) || role === 'program_head';

const pageFor = (type: string, role: Role): string | null => {
  if (type.startsWith('room_request_')) {
    if (role === 'vpaa') return 'facilities';
    return isDepartmentScheduler(role) ? 'room-requests' : null;
  }

  switch (type) {
    case 'incoming_cross_department_course':
    case 'incoming_cross_department_courses':
    case 'cross_department_instructors_released':
      return isDepartmentScheduler(role) ? 'cross-department-assignments' : null;
    case 'cross_department_instructor_assignments_completed':
      return isDepartmentScheduler(role) ? 'course-assignments' : null;
    case 'schedule_submitted':
      return role === 'dean' ? 'schedules/approval' : 'schedules';
    case 'schedule_approved_by_dean':
      return role === 'vpaa' ? 'schedules/approval' : 'schedules';
    case 'schedule_returned_by_dean':
    case 'schedule_returned_by_vpaa':
    case 'schedule_withdrawn':
      return isDepartmentScheduler(role) ? 'schedule-management' : 'schedules';
    case 'cross_department_sections_returned':
    case 'instructor_assigned':
    case 'instructor_assignment_released':
    case 'instructor_assignment_completed':
      return isDepartmentScheduler(role) ? 'instructor-assignment' : 'schedules';
    case 'schedule_approved_by_vpaa':
    case 'schedule_activity':
      return 'schedules';
    case 'program_rooms_updated':
      return isDepartmentOfficeRole(role) ? 'program-rooms' : role === 'program_head' ? 'facilities' : null;
    default:
      return null;
  }
};

export interface LinkedSlot {
  day: string;
  start_time: string;
  end_time: string;
}

const SLOT_PATTERN = /^([A-Za-z]+)@(\d{2}:\d{2})-(\d{2}:\d{2})$/;

const encodeSlots = (windows: unknown): string =>
  (Array.isArray(windows) ? windows : [])
    .filter((window): window is LinkedSlot => {
      const slot = window as Partial<LinkedSlot> | null;
      return typeof slot?.day === 'string' && typeof slot.start_time === 'string' && typeof slot.end_time === 'string';
    })
    .map((window) => `${window.day}@${window.start_time.slice(0, 5)}-${window.end_time.slice(0, 5)}`)
    .filter((slot) => SLOT_PATTERN.test(slot))
    .join(',');

export const parseLinkedSlots = (value: string | null): LinkedSlot[] =>
  (value ?? '').split(',').flatMap((slot) => {
    const match = SLOT_PATTERN.exec(slot);
    return match ? [{ day: match[1], start_time: match[2], end_time: match[3] }] : [];
  });

const queryFor = (type: string, role: Role, metadata?: Record<string, unknown> | null, semesterId?: number | null): string => {
  if (!type.startsWith('room_request_')) return '';
  const params = new URLSearchParams();
  const roomId = Number(metadata?.room_id);
  if (Number.isSafeInteger(roomId) && roomId > 0) {
    params.set('room', String(roomId));
    const slots = encodeSlots(metadata?.windows);
    if (slots) params.set('slots', slots);
  }
  const requestId = Number(metadata?.room_request_id);
  const periodId = Number(semesterId ?? metadata?.semester_id);
  if (role === 'program_head' && Number.isSafeInteger(requestId) && requestId > 0
    && Number.isSafeInteger(periodId) && periodId > 0) {
    params.set('request', String(requestId));
    params.set('semester', String(periodId));
  }
  return params.size > 0 ? `?${params}` : '';
};

export const notificationLink = (
  type: string,
  role: string,
  metadata?: Record<string, unknown> | null,
  semesterId?: number | null,
): string | undefined => {
  if ((type === 'schedule_amendment_submitted' && role === 'dean') || (type === 'schedule_amendment_pending_vpaa' && role === 'vpaa')) {
    const id = Number(metadata?.schedule_amendment_id);
    const query = Number.isSafeInteger(id) && id > 0 ? `course_addition=${id}` : 'request_type=course_addition';
    return `${role === 'dean' ? '/dean' : ''}/schedules/approval?${query}`;
  }
  if ((type === 'schedule_amendment_approved' || type.startsWith('schedule_amendment_rejected_by_'))
    && (isDepartmentOfficeRole(role) || role === 'program_head')) return `/${role}/schedule-management`;
  if (metadata?.awaiting_vpaa_approval === true
    && (type === 'incoming_cross_department_course' || type === 'incoming_cross_department_courses')) return undefined;
  if (type === 'schedule_attention_required' && (role === 'dean' || role === 'vpaa')) {
    if (metadata?.approval_stage === 'approved') return role === 'dean' ? '/dean/schedules' : '/calendar';
    return role === 'dean' ? '/dean/schedules/approval' : '/schedules/approval';
  }
  if ((type === 'room_transfer_submitted' && role === 'dean') || (type === 'room_transfer_dean_approved' && role === 'vpaa')
    || ((type === 'room_transfer_approved' || type === 'room_transfer_rejected') && role === 'dean')) {
    const query = typeof metadata?.plan_id === 'string' ? `?room_transfer=${encodeURIComponent(metadata.plan_id)}` : '';
    return `${role === 'dean' ? '/dean' : ''}/schedules/approval${query}#schedule-approval-list`;
  }
  if ((type === 'room_transfer_approved' || type === 'room_transfer_rejected') && (isDepartmentOfficeRole(role) || role === 'program_head')) {
    const params = new URLSearchParams({ recovery: 'open' });
    if (typeof metadata?.plan_id === 'string') params.set('room_transfer', metadata.plan_id);
    return `${roomReassignmentPage(role)}?${params}`;
  }
  if ((type === 'room_recovery' || type === 'room_recovery_applied') && (isDepartmentOfficeRole(role) || role === 'program_head')) {
    const id = Number(metadata?.recovery_case_id);
    const semester = Number(metadata?.semester_id);
    return `${roomReassignmentPage(role)}?recovery=${Number.isInteger(id) && id > 0 ? id : 'open'}${Number.isInteger(semester) && semester > 0 ? `&recovery_semester=${semester}` : ''}`;
  }
  if (role !== 'vpaa' && role !== 'dean' && !isDepartmentOfficeRole(role) && role !== 'program_head') return undefined;
  const page = pageFor(type, role);
  if (!page) return undefined;
  if (page === 'instructor-assignment' && (type === 'instructor_assigned' || type === 'instructor_assignment_released')) {
    const offeringDepartmentId = Number(metadata?.source_department_id);
    if (Number.isSafeInteger(offeringDepartmentId) && offeringDepartmentId > 0) {
      return `/${role}/cross-department-assignments?department=${offeringDepartmentId}`;
    }
  }
  const query = queryFor(type, role, metadata, semesterId);
  if (role === 'vpaa') return (page === 'schedules' ? '/schedules/approval' : `/${page}`) + query;
  return `/${role}/${page}${query}`;
};
