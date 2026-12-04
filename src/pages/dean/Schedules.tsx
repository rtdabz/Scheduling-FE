import { useActiveSemesterCacheSuffix } from '../../hooks/useActiveSemester';
import { useMemo, useState, useEffect } from "react";
import type { SortingState } from "@tanstack/react-table";
import { Calendar, GanttChart, Info, Layers, List, MapPin, RefreshCw, User } from "lucide-react";
import Modal from "../../components/ui/Modal";
import { ModalNotice } from "../../components/ui/ModalForm";
import { modalBody, modalLabel } from "../../components/ui/modalStyles";
import api from "../../lib/api";
import { getStoredUser } from "../../lib/storedUser";
import { formatPersonName, type PersonNameParts } from "../../lib/personName";
import ScheduleMeetingsTable from "../../components/scheduling/ScheduleMeetingsTable";
import {
  getConflictLabels,
  getModeLabel,
  useScheduleTable,
  type ScheduleConflictState,
  type ScheduleTableRow,
} from "../../components/scheduling/scheduleTableColumns";
import SearchInput from "../../components/ui/SearchInput";
import { getCachedData, hasCachedData, isCacheFresh, setCachedData } from "../../lib/dataCache";
import { useLiveRevision } from "../../hooks/useLiveRefresh";
import WeeklyScheduleTimeline from "../vpaa/calendar/WeeklyScheduleTimeline";
import { useCalendarPrint } from "../vpaa/calendar/useCalendarPrint";
import {
  buildStandardHours,
  DEFAULT_STANDARD_HOURS,
  minutesToLabel,
  toMinutes,
  findOverlaps,
  filterVpaaApprovedSchedules,
  type CalendarDepartment,
  type CalendarSchedule,
  type StandardHours,
} from "../vpaa/calendar/ganttLayout";
import LoadErrorBanner from "../../components/ui/LoadErrorBanner";
import TruncatedDataNotice from "../../components/ui/TruncatedDataNotice";
import { conflictFlagsBySchedule, fetchConflicts, type ScheduleConflict } from "../../lib/conflicts";
import type { TimeGridConfigInput } from "../../lib/timeGrid";
import type { LabelledSemester } from "../../lib/semesterLabel";

interface Section {
  id: string;
  name: string;
  departmentName: string;
}

type SubjectCategory = "major" | "minor";

interface Schedule {
  id: string;
  status?: string;
  sectionId: string;
  sectionName: string;
  departmentName: string;
  departmentCode: string;
  department?: CalendarDepartment | null;
  subjectCode: string;
  subjectName: string;
  subjectCategory: SubjectCategory;
  meetingType?: "lecture" | "laboratory" | null;
  facultyId: string;
  facultyName: string | null;
  roomId: string;
  roomName: string;
  day: "Monday" | "Tuesday" | "Wednesday" | "Thursday" | "Friday" | "Saturday" | "Sunday";
  startTime: string;
  endTime: string;
  startTime24h?: string;
  endTime24h?: string;
  mode: "on-site" | "online" | "field";
}

interface StoredUser {
  role?: string;
  department_id?: number | string;
  department?: {
    department_name?: string;
  };
}

interface Semester extends LabelledSemester {
  id: number | string;
}

interface RawSection {
  id: number | string;
  section_name: string;
  department_id?: number | string | null;
  semester_id?: number | string | null;
  department?: {
    department_name?: string;
    department_code?: string;
  } | null;
}

interface RawSchedule {
  id: number | string;
  status?: string;
  section_id?: number | string | null;
  department_id?: number | string | null;
  faculty_id?: number | string | null;
  room_id?: number | string | null;
  semester_id?: number | string | null;
  day: string;
  start_time: string;
  end_time: string;
  mode?: Schedule["mode"];
  meeting_type?: "lecture" | "laboratory" | null;
  section?: {
    section_name?: string;
  } | null;
  department?: {
    department_name?: string;
    department_code?: string;
  } | null;
  course?: {
    course_code?: string;
    course_name?: string;
    course_category?: SubjectCategory;
  } | null;
  subject?: {
    subject_code?: string;
    subject_name?: string;
    subject_category?: SubjectCategory;
  } | null;
  faculty?: PersonNameParts | null;
  room?: {
    room_code?: string;
    building?: string | null;
  } | null;
}

interface DeanSchedulesPageData {
  sections: Section[];
  schedules: Schedule[];
  schedulesTruncated?: boolean;
  semester?: Semester | null;
  standardHours?: StandardHours;
}

const dayMapToIndex: Record<string, number> = {
  "Monday": 0, "Mon": 0,
  "Tuesday": 1, "Tue": 1,
  "Wednesday": 2, "Wed": 2,
  "Thursday": 3, "Thu": 3,
  "Friday": 4, "Fri": 4,
  "Saturday": 5, "Sat": 5,
  "Sunday": 6, "Sun": 6
};

const DAYS_MAP: Schedule["day"][] = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const formatMeetingTime = (time: string): string => {
  const minutes = toMinutes(time);
  return minutes === null ? "" : minutesToLabel(minutes);
};

type ViewMode = "table" | "grid";

const to24h = (label: string): string => {
  const match = label.match(/^(\d+)(?::(\d+))?\s*(AM|PM)$/i);
  if (!match) return "";
  let hour = Number(match[1]) % 12;
  if (match[3].toUpperCase() === "PM") hour += 12;
  return `${String(hour).padStart(2, "0")}:${String(Number(match[2] ?? 0)).padStart(2, "0")}`;
};

const scheduleSortKey = (schedule: Schedule) =>
  DAYS_MAP.indexOf(schedule.day) * 10_000 + (toMinutes(schedule.startTime24h ?? to24h(schedule.startTime)) ?? 0);

const toNumberOrNull = (value: string): number | null => (value ? Number(value) : null);

const toCalendarSchedule = (schedule: Schedule): CalendarSchedule => {
  const [firstName, ...rest] = (schedule.facultyName ?? "").split(" ");
  return {
    id: Number(schedule.id),
    status: schedule.status,
    day: schedule.day,
    start_time: schedule.startTime24h ?? to24h(schedule.startTime),
    end_time: schedule.endTime24h ?? to24h(schedule.endTime),
    meeting_type: schedule.meetingType ?? null,
    mode: schedule.mode,
    department: schedule.department ?? { id: 0, department_code: schedule.departmentCode, department_name: schedule.departmentName },
    room_id: toNumberOrNull(schedule.roomId),
    room: schedule.roomId ? { id: Number(schedule.roomId), room_code: schedule.roomName } : null,
    faculty_id: toNumberOrNull(schedule.facultyId),
    faculty: schedule.facultyId && schedule.facultyName
      ? { id: Number(schedule.facultyId), first_name: firstName, last_name: rest.join(" ") }
      : null,
    section_id: toNumberOrNull(schedule.sectionId),
    section: schedule.sectionId ? { id: Number(schedule.sectionId), section_name: schedule.sectionName } : null,
    course: { course_code: schedule.subjectCode, course_name: schedule.subjectName },
  };
};

const filterClass = "h-9 min-w-0 max-w-full cursor-pointer rounded-xl border border-gray-300 bg-white px-2.5 text-xs font-bold text-gray-800 outline-none focus:border-[#5A1220]";
const MODE_OPTIONS = [
  { value: "All", label: "All Modes" },
  { value: "on-site", label: "On-Site" },
  { value: "online", label: "Online" },
  { value: "field", label: "Field" },
] as const;

export default function DeanScheduleViewer() {
  const [selectedSectionId, setSelectedSectionId] = useState("All");
  const [selectedMode, setSelectedMode] = useState("All");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [searchTerm, setSearchTerm] = useState("");
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 10 });
  const user = getStoredUser() as StoredUser | null;
  const userDeptId = user?.department_id;
  const isVpaa = user?.role === "vpaa";
  const userDeptName = user?.department?.department_name || "College of Information Technology";
  const deanSchedulesCacheKey = `page:dean-schedules:${userDeptId ?? 'all'}:published` + useActiveSemesterCacheSuffix();
  const cachedDeanSchedulesData = getCachedData<DeanSchedulesPageData>(deanSchedulesCacheKey);
  const [sections, setSections] = useState<Section[]>(cachedDeanSchedulesData?.sections ?? []);
  const [schedules, setSchedules] = useState<Schedule[]>(() => filterVpaaApprovedSchedules(cachedDeanSchedulesData?.schedules ?? []));
  const [isLoading, setIsLoading] = useState(!hasCachedData(deanSchedulesCacheKey));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [semester, setSemester] = useState(cachedDeanSchedulesData?.semester ?? null);
  const { isPrinting, printSchedule } = useCalendarPrint({
    isVpaa,
    departmentId: userDeptId ?? (isVpaa ? "all" : null),
    semesterId: semester ? Number(semester.id) : null,
  });
  const [standardHours, setStandardHours] = useState(cachedDeanSchedulesData?.standardHours ?? DEFAULT_STANDARD_HOURS);
  const [schedulesTruncated, setSchedulesTruncated] = useState(cachedDeanSchedulesData?.schedulesTruncated ?? false);
  const [reloadKey, setReloadKey] = useState(0);
  const liveRevision = useLiveRevision(['schedules', 'sections', 'approvals', 'departments', 'settings'], true);
  const [selectedScheduleRecord, setSelectedSchedule] = useState<Schedule | null>(null);
  const [serverConflicts, setServerConflicts] = useState<ScheduleConflict[]>([]);

  useEffect(() => {
    if (liveRevision === 0 && reloadKey === 0 && isCacheFresh(deanSchedulesCacheKey)
      && getCachedData<DeanSchedulesPageData>(deanSchedulesCacheKey)?.standardHours) return;
    let active = true;

    const loadData = async () => {
      setLoadError(null);
      try {
        if (liveRevision === 0 && !hasCachedData(deanSchedulesCacheKey)) setIsLoading(true);
        const response = await api.get<{
          active_semester: Semester | null;
          time_grid?: TimeGridConfigInput | null;
          sections: RawSection[];
          schedules: RawSchedule[];
          departments?: CalendarDepartment[];
          schedules_truncated?: boolean;
        }>('/initial-data', { params: { view: 'published', schedule_limit: 2000 } });
        if (!active) return;
        const semester = response.data.active_semester;
        const grid = response.data.time_grid;
        const hours = buildStandardHours(grid?.opening_time, grid?.closing_time, grid?.slot_minutes);

        let rawSections = response.data.sections;
        if (semester) {
          rawSections = rawSections.filter((s) => Number(s.semester_id) === Number(semester.id));
        }
        if (userDeptId) {
          rawSections = rawSections.filter((s) => Number(s.department_id) === Number(userDeptId));
        }
        const mappedSections = rawSections.map((s) => ({
            id: s.id.toString(),
            name: s.section_name,
            departmentName: s.department?.department_name ?? ""
        }));
        setSections(mappedSections);

        let rawSchedules = filterVpaaApprovedSchedules(response.data.schedules);
        if (semester) {
          rawSchedules = rawSchedules.filter((s) => Number(s.semester_id) === Number(semester.id));
        }
        if (userDeptId) {
          rawSchedules = rawSchedules.filter((s) => Number(s.department_id) === Number(userDeptId));
        }

        const departmentsById = new Map((response.data.departments ?? []).map(department => [department.id, department]));
        const mappedSchedules: Schedule[] = rawSchedules.map((item) => {
          let roomName = "";
          if (item.room) {
            if (item.room.room_code === "ONLINE") roomName = "Online";
            else if (item.room.room_code === "FIELD") roomName = "Field";
            else roomName = item.room.room_code + (item.room.building ? ` - ${item.room.building}` : '');
          }

          const dayIndex = dayMapToIndex[item.day] ?? 0;

          return {
            id: item.id.toString(),
            status: item.status,
            sectionId: item.section_id ? item.section_id.toString() : "",
            sectionName: item.section?.section_name ?? "",
            departmentName: item.department?.department_name ?? userDeptName,
            departmentCode: item.department?.department_code ?? "",
            department: departmentsById.get(Number(item.department_id)) ?? null,
            subjectCode: item.course?.course_code ?? item.subject?.subject_code ?? "",
            subjectName: item.course?.course_name ?? item.subject?.subject_name ?? "",
            subjectCategory: (item.course?.course_category ?? item.subject?.subject_category ?? "major") as SubjectCategory,
            meetingType: item.meeting_type ?? null,
            facultyId: item.faculty_id ? item.faculty_id.toString() : "",
            facultyName: item.faculty ? formatPersonName(item.faculty) : null,
            roomId: item.room_id ? item.room_id.toString() : "",
            roomName,
            day: DAYS_MAP[dayIndex] || "Monday",
            startTime: formatMeetingTime(item.start_time),
            endTime: formatMeetingTime(item.end_time),
            startTime24h: item.start_time,
            endTime24h: item.end_time,
            mode: item.mode ?? "on-site"
          };
        });
        setSchedules(mappedSchedules);
        setSemester(semester);
        setStandardHours(hours);
        const truncated = response.data.schedules_truncated === true;
        setSchedulesTruncated(truncated);
        setCachedData<DeanSchedulesPageData>(deanSchedulesCacheKey, {
          sections: mappedSections,
          schedules: mappedSchedules,
          schedulesTruncated: truncated,
          semester,
          standardHours: hours,
        });
      } catch {
        if (active) setLoadError('The department schedule could not be loaded.');
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void loadData();
    return () => { active = false; };
  }, [deanSchedulesCacheKey, userDeptId, userDeptName, liveRevision, reloadKey]);

  const filteredSchedules = useMemo(() => {
    if (selectedSectionId === "All" && selectedMode === "All") return schedules;
    return schedules.filter((schedule) => {
      if (selectedSectionId !== "All" && schedule.sectionId !== selectedSectionId) return false;
      if (selectedMode !== "All" && schedule.mode !== selectedMode) return false;
      return true;
    });
  }, [schedules, selectedMode, selectedSectionId]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchConflicts({ departmentId: userDeptId ? Number(userDeptId) : null, signal: controller.signal })
      .then(setServerConflicts)
      .catch(() => undefined);

    return () => controller.abort();
  }, [schedules, userDeptId]);
  const conflictMap = useMemo(() => conflictFlagsBySchedule(serverConflicts.filter((conflict) => (
    filterVpaaApprovedSchedules(conflict.schedules).length === conflict.schedules.length
  ))), [serverConflicts]);

  // The department page always shows its latest conflict list; Details passes its own check state instead.
  const conflictState = useMemo<ScheduleConflictState>(() => ({ status: "ready", flags: conflictMap }), [conflictMap]);
  const tableRows = useMemo<ScheduleTableRow[]>(
    () => filteredSchedules.map((schedule) => ({ ...schedule, sortKey: scheduleSortKey(schedule) })),
    [filteredSchedules],
  );

  const table = useScheduleTable({
    rows: tableRows,
    conflicts: conflictState,
    searchTerm,
    onSearchTermChange: setSearchTerm,
    sorting,
    onSortingChange: setSorting,
    pagination,
    onPaginationChange: setPagination,
  });

  const resetPage = () => setPagination((current) => ({ ...current, pageIndex: 0 }));
  const changeSearch = (query: string) => {
    setSearchTerm(query);
    resetPage();
  };
  const changeMode = (mode: string) => {
    setSelectedMode(mode);
    resetPage();
  };
  const showGrid = viewMode === "grid";
  const selectedSchedule = schedules
    .find((schedule) => schedule.id === selectedScheduleRecord?.id) ?? null;
  const selectedConflictLabels = selectedSchedule
    ? getConflictLabels(conflictMap.get(selectedSchedule.id))
    : [];

  const scheduleById = useMemo(() => new Map(schedules.map((schedule) => [Number(schedule.id), schedule])), [schedules]);
  const calendarSchedules = useMemo(() => schedules.map(toCalendarSchedule), [schedules]);
  const scopeSchedules = useMemo(
    () => filteredSchedules === schedules ? calendarSchedules : filteredSchedules.map(toCalendarSchedule),
    [calendarSchedules, filteredSchedules, schedules],
  );
  const ganttOverlaps = useMemo(() => findOverlaps(calendarSchedules), [calendarSchedules]);

  const resetScopeFilters = () => {
    setSelectedSectionId("All");
    setSelectedMode("All");
    resetPage();
  };

  const handleResetFilters = () => {
    resetScopeFilters();
    setSearchTerm("");
    setSorting([]);
    setViewMode("grid");
  };


  const filterControls = (
    <>
      <select
        aria-label="Section"
        value={selectedSectionId}
        onChange={(event) => { setSelectedSectionId(event.target.value); resetPage(); }}
        className={filterClass}
      >
        <option value="All">All Sections</option>
        {sections.map((section) => (
          <option key={section.id} value={section.id}>{section.name}</option>
        ))}
      </select>
      {!showGrid && (
        <select
          aria-label="Mode"
          value={selectedMode}
          onChange={(event) => changeMode(event.target.value)}
          className={filterClass}
        >
          {MODE_OPTIONS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
      )}
      <div className="inline-flex h-9 shrink-0 rounded-xl border border-slate-200 bg-white p-0.5 shadow-sm" role="group" aria-label="View">
        {([
          { value: "table", label: "Table", icon: List },
          { value: "grid", label: "Gantt", icon: GanttChart },
        ] as const).map(({ value, label, icon: Icon }) => {
          const active = value === viewMode;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={active}
              onClick={() => setViewMode(value)}
              className={`selection-indicator flex items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${active ? '' : 'text-slate-600 hover:bg-slate-50'}`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </div>
    </>
  );

  const notices = loadError ? (
    <LoadErrorBanner message={loadError} onRetry={() => setReloadKey((key) => key + 1)} />
  ) : schedulesTruncated ? (
    <TruncatedDataNotice>
      The department has more class meetings than can be loaded at once, so this timetable may be missing classes.
    </TruncatedDataNotice>
  ) : null;

  return (
    <div id="schedules-page" className="min-w-0">
      <div id="schedules-list">
        {showGrid ? (
          <WeeklyScheduleTimeline
            schedules={calendarSchedules}
            scopeSchedules={scopeSchedules}
            overlaps={ganttOverlaps}
            semester={semester}
            standardHours={standardHours}
            isLoading={isLoading}
            searchQuery={searchTerm}
            onSearchChange={changeSearch}
            filterControls={filterControls}
            modeFilter={{ value: selectedMode, options: MODE_OPTIONS, onChange: changeMode }}
            clearScopeFilters={selectedSectionId !== "All" || selectedMode !== "All" ? resetScopeFilters : undefined}
            notices={notices}
            onPrint={() => { void printSchedule(); }}
            isPrinting={isPrinting}
            onSelect={(meeting) => setSelectedSchedule(scheduleById.get(meeting.id) ?? null)}
            detailsOpen={selectedSchedule !== null}
          />
        ) : (
          <>
            {notices && <div className="mb-4">{notices}</div>}
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50/70 p-4">
                <SearchInput
                  value={searchTerm}
                  onChange={(event) => changeSearch(event.target.value)}
                  placeholder="Search course, section, room, instructor..."
                  containerClassName="relative min-w-[180px] flex-1"
                  className="!py-2 !text-xs"
                />
                {filterControls}
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-600 shadow-sm hover:bg-slate-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Reset
                </button>
              </div>
              <div className="border-b border-slate-200 bg-[#C9952A]/10 px-4 py-2.5 text-xs font-semibold text-[#4e0a10]">
                Simultaneous classes are not necessarily conflicts. Only Instructor, Room, or Section conflicts are marked in red.
              </div>
              <ScheduleMeetingsTable
                table={table}
                conflicts={conflictState}
                isLoading={isLoading}
                ariaLabel="Department schedules"
                onRowClick={(row) => setSelectedSchedule(scheduleById.get(Number(row.id)) ?? null)}
              />
              <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 bg-slate-50/50 px-6 py-4 text-xs font-semibold text-slate-500">
                <span className="flex items-center gap-1.5">
                  <Layers className="h-4 w-4 text-slate-400" />
                  Read-only department schedule
                </span>
                <span className="flex items-center gap-1.5">
                  <Calendar className="h-4 w-4 text-slate-400" />
                  {userDeptName}
                </span>
              </div>
            </div>
          </>
        )}
      </div>

      {selectedSchedule && (
        <Modal
          isOpen
          onClose={() => setSelectedSchedule(null)}
          title={selectedSchedule.subjectName}
          description={selectedSchedule.subjectCode}
          closeLabel="Close schedule details"
          headerActions={selectedSchedule.subjectCategory === "major" && selectedSchedule.meetingType && (
            <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
              selectedSchedule.meetingType === "laboratory"
                ? "border-violet-200 bg-violet-50 text-violet-700"
                : "border-sky-200 bg-sky-50 text-sky-700"
            }`}>
              {selectedSchedule.meetingType === "laboratory" ? "Lab" : "Lec"}
            </span>
          )}
        >
          <div className={modalBody}>
            <dl className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
              {[
                { icon: Layers, label: "Section", value: selectedSchedule.sectionName },
                { icon: MapPin, label: "Room", value: selectedSchedule.roomName || "Unassigned" },
                { icon: User, label: "Instructor", value: selectedSchedule.facultyName ?? "Unassigned" },
                { icon: Calendar, label: "Schedule", value: `${selectedSchedule.day}, ${selectedSchedule.startTime} - ${selectedSchedule.endTime}` },
                { icon: Info, label: "Mode", value: getModeLabel(selectedSchedule.mode) },
              ].map(({ icon: Icon, label, value }) => (
                <div key={label} className="flex items-start gap-3 px-4 py-2.5">
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[#C9952A]" aria-hidden="true" />
                  <div className="min-w-0">
                    <dt className={`${modalLabel} mb-0.5`}>{label}</dt>
                    <dd className="break-words text-sm font-semibold text-slate-800">{value}</dd>
                  </div>
                </div>
              ))}
            </dl>
            {selectedConflictLabels.length > 0 && (
              <ModalNotice tone="error">
                <p className="font-bold">Confirmed conflict</p>
                {selectedConflictLabels.join(", ")}
              </ModalNotice>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
