import api from '../../../lib/api';
import type { ApiScheduleRecord, ApiSectionRecord } from '../../ClassSchedules/SchedulerPanel/types';
import { departmentIdOf, filterVpaaApprovedSchedules, type CalendarSchedule } from './ganttLayout';

export type PublishedCalendarMeeting = CalendarSchedule & ApiScheduleRecord & { section?: ApiSectionRecord | null };

interface CalendarPageResponse {
  data: PublishedCalendarMeeting[];
  next_cursor: string | null;
}

export async function fetchPublishedCalendar(semesterId: number, departmentId: string, signal: AbortSignal) {
  const meetings: PublishedCalendarMeeting[] = [];
  let cursor: string | null = null;
  do {
    const { data: page }: { data: CalendarPageResponse } = await api.get<CalendarPageResponse>('/schedules', {
      signal,
      params: {
        view: 'gantt', paginate: true, per_page: 1000, with_signatories: true, semester_id: semesterId,
        ...(departmentId === 'all' ? {} : { department_id: Number(departmentId) }),
        ...(cursor === null ? {} : { cursor }),
      },
    });
    meetings.push(...page.data);
    cursor = page.next_cursor;
  } while (cursor !== null);

  return filterVpaaApprovedSchedules(meetings).filter((meeting) => Number(meeting.semester_id) === semesterId
    && (departmentId === 'all' || String(departmentIdOf(meeting)) === departmentId));
}
