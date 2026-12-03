import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '../../lib/api';
import { apiErrorStatus } from '../../lib/apiError';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';
import { useToast } from '../../context/ToastContext';
import ScheduleDetailModal from './calendar/ScheduleDetailModal';
import WeeklyScheduleTimeline from './calendar/WeeklyScheduleTimeline';
import { useCalendarPrint } from './calendar/useCalendarPrint';
import { fetchPublishedCalendar, type PublishedCalendarMeeting } from './calendar/publishedCalendar';
import {
  DEFAULT_STANDARD_HOURS,
  buildStandardHours,
  departmentIdOf,
  findOverlaps,
  withCalendarDepartments,
  type CalendarDepartment,
  type CalendarSchedule,
  type StandardHours,
} from './calendar/ganttLayout';

interface ActiveSemester {
  id: number;
  academic_year: string;
  semester: string;
}

interface TimeslotSettingsResponse {
  settings?: { opening_time?: string | null; closing_time?: string | null; slot_interval?: number | null };
}

interface CalendarData {
  schedules: PublishedCalendarMeeting[];
  campusSchedules: PublishedCalendarMeeting[];
  departmentId: string;
  departments: CalendarDepartment[];
  semester: ActiveSemester | null;
  standardHours: StandardHours;
}

const EMPTY_CALENDAR: CalendarData = {
  schedules: [],
  campusSchedules: [],
  departmentId: 'all',
  departments: [],
  semester: null,
  standardHours: DEFAULT_STANDARD_HOURS,
};

const toStandardHours = (response: TimeslotSettingsResponse | null | undefined): StandardHours => {
  return buildStandardHours(response?.settings?.opening_time, response?.settings?.closing_time, response?.settings?.slot_interval);
};

export default function VpaaCalendarPage() {
  const { toast } = useToast();
  const toastRef = useRef(toast);
  useEffect(() => { toastRef.current = toast; });
  const [data, setData] = useState(EMPTY_CALENDAR);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const campus = useRef<{ semesterId: number; schedules: PublishedCalendarMeeting[] } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [departmentId, setDepartmentId] = useState('all');
  const [selected, setSelected] = useState<CalendarSchedule | null>(null);
  const scopeLoading = isLoading || (data.semester !== null && data.departmentId !== departmentId);
  const semester = scopeLoading ? null : data.semester;
  const { isPrinting, printSchedule } = useCalendarPrint({
    isVpaa: true, departmentId, semesterId: data.semester?.id ?? null, meetings: data.schedules,
  });

  const fetchData = useCallback(async (verify = true, reuseCampus = false) => {
    request.current?.abort();
    const { signal } = (request.current = new AbortController());
    if (!reuseCampus) campus.current = null;
    if (verify) setIsLoading(true);
    setLoadError(null);
    try {
      const [semesterRes, timeslotRes, departmentRes] = await Promise.all([
        api.get<ActiveSemester>('/semesters/active', { signal }),
        api.get<TimeslotSettingsResponse>('/timeslots', { signal }).catch(() => ({ data: null })),
        api.get<CalendarDepartment[]>('/departments', { signal }),
      ]);
      if (signal.aborted) return;
      const semester = semesterRes.data;
      if (!semester?.id) throw new Error('Missing active semester');
      const campusRequest = campus.current?.semesterId === semester.id
        ? Promise.resolve(campus.current.schedules)
        : fetchPublishedCalendar(semester.id, 'all', signal);
      const [campusSchedules, schedules] = await Promise.all([
        campusRequest,
        departmentId === 'all' ? campusRequest : fetchPublishedCalendar(semester.id, departmentId, signal),
      ]);
      if (signal.aborted) return;
      campus.current = { semesterId: semester.id, schedules: campusSchedules };

      const next: CalendarData = {
        schedules,
        campusSchedules,
        departmentId,
        departments: Array.isArray(departmentRes.data) ? departmentRes.data : [],
        semester,
        standardHours: toStandardHours(timeslotRes.data),
      };
      setData(next);
      const visibleIds = new Set(schedules.map((schedule) => schedule.id));
      setSelected((record) => record && (visibleIds.has(record.id) || campusSchedules.some((schedule) => (
        schedule.id === record.id && String(departmentIdOf(schedule)) !== departmentId
      ))) ? record : null);
    } catch (err) {
      if (signal.aborted) return;
      setData(EMPTY_CALENDAR);
      setSelected(null);
      const message = apiErrorStatus(err) === 404
        ? 'The active semester is unavailable.'
        : 'Could not load the current semester calendar.';
      setLoadError(message);
      toastRef.current.error('Calendar Unavailable', message);
    } finally {
      if (!signal.aborted) setIsLoading(false);
    }
  }, [departmentId]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void fetchData(true, true); }, 0);
    return () => {
      window.clearTimeout(timer);
      request.current?.abort();
    };
  }, [fetchData]);
  useLiveRefresh(['schedules', 'departments', 'settings', 'academic-period'], (topics) => {
    void fetchData(topics.length === 0 || topics.includes('settings') || topics.includes('academic-period'));
  }, true);

  const { departments, standardHours } = data;
  const scopeSchedules = useMemo(() => semester ? withCalendarDepartments(data.schedules, departments) : [], [data.schedules, departments, semester]);
  const schedules = useMemo(() => departmentId === 'all' || !semester
    ? scopeSchedules
    : [...scopeSchedules, ...withCalendarDepartments(data.campusSchedules.filter((meeting) => String(departmentIdOf(meeting)) !== departmentId), departments)],
  [data.campusSchedules, departmentId, departments, scopeSchedules, semester]);
  const selectedSchedule = schedules.find((schedule) => schedule.id === selected?.id) ?? null;

  const overlaps = useMemo(() => findOverlaps(schedules), [schedules]);

  const changeDepartment = (id: string) => {
    if (id === departmentId) return;
    request.current?.abort();
    setSelected(null);
    setDepartmentId(id);
  };

  return (
    <div id="calendar-page" className="min-w-0 font-sans">
      <WeeklyScheduleTimeline
        schedules={schedules}
        scopeSchedules={scopeSchedules}
        overlaps={overlaps}
        semester={semester}
        standardHours={standardHours}
        isLoading={scopeLoading}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        filterControls={
            <select
              value={departmentId}
              onChange={(event) => changeDepartment(event.target.value)}
              aria-label="Department"
              className="h-9 min-w-0 max-w-full cursor-pointer rounded-xl border border-gray-300 bg-white px-2.5 text-xs font-bold text-gray-800 outline-none focus:border-[#5A1220] sm:max-w-[200px]"
            >
              <option value="all">All departments</option>
              {departments.map((department) => (
                <option key={department.id} value={String(department.id)}>{department.department_code} – {department.department_name}</option>
              ))}
            </select>
        }
        clearScopeFilters={departmentId === 'all' ? undefined : () => changeDepartment('all')}
        showRowGrouping
        onPrint={() => { void printSchedule(); }}
        isPrinting={isPrinting}
        onSelect={setSelected}
        detailsOpen={selectedSchedule !== null}
        notices={loadError && (
              <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {loadError}
                <button type="button" onClick={() => void fetchData()} className="ml-2 font-bold underline">Retry</button>
              </p>
        )}
      />

      <ScheduleDetailModal
        schedule={selectedSchedule}
        allSchedules={schedules}
        overlaps={overlaps}
        onClose={() => setSelected(null)}
        onSelect={setSelected}
      />
    </div>
  );
}
