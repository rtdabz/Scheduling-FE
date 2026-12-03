import api from './api';
import type { RoomRequestStatus, RoomRequestWindow } from './roomRequests';
import {
  mapApiScheduleToItem,
  mapInitialData,
  type InitialDataResponse,
  type SchedulerCacheData,
} from '../pages/ClassSchedules/SchedulerPanel/hooks/initialDataMapper';
import type { ScheduleItem } from '../pages/ClassSchedules/SchedulerPanel/types';

export interface ReportProgram {
  id: number;
  code: string;
  name: string;
  complete_section_count: number;
  instructor_count: number;
  room_booking_count?: number;
}

export interface ReportDepartment {
  id: number;
  code: string;
  name: string;
  /** Uploaded department logo (an image data URL), when one exists. */
  logo?: string | null;
  can_print_department: boolean;
  complete_section_count: number;
  instructor_count: number;
  room_booking_count?: number;
  programs: ReportProgram[];
}

/** An academic term holding VPAA-approved classes in the viewer's scope. */
export interface ReportTerm {
  id: number;
  academic_year: string;
  semester: string;
  is_active: boolean;
}

export interface ReportsOverview {
  /** The term the counts cover; null when they span every term. */
  semester?: ReportTerm | null;
  /** Terms with approved data, newest first. Absent from older API responses. */
  terms?: ReportTerm[];
  departments: ReportDepartment[];
}

export interface RoomReportSummary {
  total_rooms: number;
  total_laboratories: number;
  unavailable_rooms: number;
  rooms?: InitialDataResponse['rooms'];
  borrowed_rooms?: InitialDataResponse['rooms'];
  requests: {
    id: number;
    semester_id?: number | null;
    term?: ReportTerm | null;
    room_code: string | null;
    requester: string | null;
    requested_by: string | null;
    status: RoomRequestStatus;
    direction: 'sent' | 'received';
    owner_department: string | null;
    windows: RoomRequestWindow[];
  }[];
}

export interface ReportData extends SchedulerCacheData {
  roomSummary?: RoomReportSummary;
  roomBookings?: ScheduleItem[];
  terms?: ReportTerm[];
}

export const fetchReportsOverview = async (semesterId: number | 'active' | null = null): Promise<ReportsOverview> =>
  (await api.get<ReportsOverview>('/reports', {
    params: semesterId === null ? undefined : { semester_id: semesterId },
  })).data;

export const fetchReportData = async (
  departmentId: number,
  programId: number | null,
  semesterId: number | null = null,
): Promise<ReportData> => {
  const params: Record<string, number> = {};
  if (programId !== null) params.program_id = programId;
  if (semesterId !== null) params.semester_id = semesterId;
  const response = await api.get<InitialDataResponse & {
    room_summary?: RoomReportSummary & { bookings?: InitialDataResponse['schedules'] };
    terms?: ReportTerm[];
  }>(`/reports/departments/${departmentId}`, {
    params: Object.keys(params).length ? params : undefined,
  });
  if (semesterId !== null && Number(response.data.active_semester?.id) !== semesterId) {
    throw new Error('The report did not match the selected academic term.');
  }

  return {
    ...mapInitialData(response.data, { isVpaa: true, includeAllTerms: semesterId === null }),
    roomSummary: response.data.room_summary,
    roomBookings: response.data.room_summary?.bookings?.map(mapApiScheduleToItem),
    terms: response.data.terms,
  };
};
