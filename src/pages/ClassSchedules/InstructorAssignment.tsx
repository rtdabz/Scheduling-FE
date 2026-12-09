import { useActiveSemesterCacheSuffix } from '../../hooks/useActiveSemester';
import { buttonClass } from '../../components/ui/buttonStyles';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  ChevronRight,
  Clock3,
  LayoutList,
  Lock,
  Search,
  ShieldCheck,
  Undo2,
  UserMinus,
} from "lucide-react";
import axios from "axios";
import api from "../../lib/api";
import { useToast } from "../../context/ToastContext";
import { withProBonoConfirmation } from "../../lib/proBonoConfirmation";
import {
  fetchConflicts,
  fetchResolvedConflicts,
  type ConflictRule,
} from "../../lib/conflicts";
import ResolveConflictModal from "./SchedulerPanel/Modals/ResolveConflictModal";

const FACULTY_CONFLICT_ONLY: ConflictRule[] = ["faculty_conflict"];

const INSTRUCTOR_CLASH_RULES = new Set(["faculty_conflict", "part_time_faculty_availability"]);

interface InstructorAssignmentViolation {
  rule: string;
  message: string;
  schedule_id?: number;
}

interface RefusedInstructorConflict {
  scheduleId: string;
  facultyId: string;
  violations: InstructorAssignmentViolation[];
}

const instructorConflictsFrom = (err: unknown): InstructorAssignmentViolation[] => {
  if (!axios.isAxiosError(err) || err.response?.status !== 422) return [];
  const violations = (err.response.data as { violations?: unknown } | undefined)?.violations;
  if (!Array.isArray(violations)) return [];
  return violations
    .filter((violation): violation is InstructorAssignmentViolation =>
      INSTRUCTOR_CLASH_RULES.has((violation as { rule?: unknown })?.rule as string)
      && typeof (violation as { message?: unknown })?.message === "string"
      && Boolean(violation.message.trim()));
};
import Skeleton from "../../components/ui/Skeleton";
import LoadErrorBanner from "../../components/ui/LoadErrorBanner";
import DepartmentLogo from "../../components/ui/DepartmentLogo";
import DataTable from "../../components/ui/DataTable";
import { useDataTable } from "../../components/ui/useDataTable";
import type { ColumnDef } from "@tanstack/react-table";
import { getCachedData, hasCachedData, loadCachedData, setCachedData } from "../../lib/dataCache";
import { instructorMeetingGroupKey, isIncomingInstructorAssignment } from "./SchedulerPanel/instructorAssignmentScope";
import { useLiveRevision } from "../../hooks/useLiveRefresh";
import { invalidateCacheGroups } from "../../lib/cacheGroups";
import { publishLiveTopics } from "../../lib/liveUpdates";
import { applySavedAssignmentAvailability, instructorAssignmentsCacheKeyFor, observeSavedInstructorAvailability } from "../../lib/instructorAvailabilitySync";
import { getStoredUser } from "../../lib/storedUser";
import { apiErrorMessage, apiErrorStatus } from "../../lib/apiError";
import { availabilityWarningMessage, isOutsideAvailability } from "../../lib/availabilityWindows";
import { proBonoOptionNote, type LoadTier } from "../../lib/facultyLoad";
import ConfirmModal from "../../components/ui/ConfirmModal";
import WeeklyTimetableGrid from "../../components/scheduling/WeeklyTimetableGrid";
import { configureTimeGrid, gridOpeningMinutes, slotCount, slotMinutes, type TimeGridConfigInput } from "../../lib/timeGrid";
import WorkflowGuideButton from "../../components/help/WorkflowGuideButton";
import { useWorkflowGuide } from "../../hooks/useWorkflowGuide";
import MasterGantt from "../vpaa/calendar/MasterGantt";
import {
  buildGanttDays,
  filterVpaaApprovedSchedules,
  buildTimeWindow,
  dayIndexOf,
  findOverlaps,
  type CalendarSchedule,
  type StandardHours,
} from "../vpaa/calendar/ganttLayout";
import type { ZoomLevel } from "../vpaa/calendar/ganttPresentation";
import FacultyModal from "./SchedulerPanel/Modals/FacultyModal";
import AssignmentWorklist from "./AssignmentWorklist";
import type { WorklistClass } from "./AssignmentWorklist";
import { eligibleFacultiesForSubject, requiredTeachingProgramId, subjectForSchedule } from "./SchedulerPanel/facultyEligibility";
import type {
  ApiScheduleRecord,
  Faculty,
  FacultyAssignmentPopupState,
  ScheduleItem,
  Subject,
} from "./SchedulerPanel/types";
import { INSTRUCTOR_ASSIGNABLE_STATUSES } from "./SchedulerPanel/types";
import { mapApiScheduleToItem } from "./SchedulerPanel/hooks/initialDataMapper";
import { formatPersonName, personSortName, type PersonNameParts } from "../../lib/personName";

interface ApiDepartment {
  id: number;
  department_code: string;
  department_name: string;
  logo?: string | null;
}

interface ApiSemester {
  id: number;
  academic_year: string;
  semester: string;
  is_active: boolean | number;
}

interface ApiSubject {
  id: number;
  course_code?: string;
  subject_code: string;
  course_name?: string;
  subject_name: string;
  course_category?: string;
  subject_category: string;
  units?: number | null;
  lecture_hours?: number | null;
  lab_hours?: number | null;
  semester?: string;
  year_level?: number | string | null;
  room_type_required?: string | null;
  status?: "active" | "inactive";
  department_id: number | null;
  teaching_department_id?: number | null;
  teaching_program_id?: number | null;
  program_id?: number | null;
  program?: { id?: number; code?: string; name?: string } | null;
  department?: ApiDepartment | null;
  teaching_department?: ApiDepartment | null;
}

interface ApiFaculty extends PersonNameParts {
  id: number;
  first_name: string;
  last_name: string;
  department_id: number;
  program_id?: number | null;
  employment_type?: "full-time" | "part-time";
  status?: "active" | "inactive";
  max_units?: number | null;
  deload_units?: number | null;
  overload_units?: number | null;
  assigned_units?: number | null;
  has_confirmed_pro_bono?: boolean;
  profile_picture?: string | null;
  department?: ApiDepartment | null;
  program?: { id?: number; code?: string; name?: string } | null;
  required_units?: number | null;
  unit_ceiling?: number | null;
  availabilities?: Array<{
    day_index: number;
    start_time: string;
    end_time: string;
  }>;
  standard_availabilities?: Array<{
    day_index: number;
    start_time: string;
    end_time: string;
  }>;
}

interface ApiSchedule {
  id: number;
  semester_id: number;
  department_id: number;
  program_id?: number | null;
  course_id?: number;
  subject_id?: number;
  faculty_id: number | null;
  pro_bono?: boolean;
  faculty_assignment_done?: boolean | number;
  instructor_assignment_incoming?: boolean;
  instructor_assignment_returnable?: boolean;
  instructor_assignment_visible?: boolean;
  delegation_returned_from_department_id?: number | null;
  section_teaching_department_id?: number | null;
  section_teaching_program_id?: number | null;
  section_id?: number;
  room_id?: number | null;
  day: string;
  start_time: string;
  end_time: string;
  mode?: "on-site" | "online" | "field";
  is_hybrid?: boolean | number;
  preferred_pattern?: string | null;
  split_group_id?: string | null;
  meeting_type?: "lecture" | "laboratory" | null;
  meeting_index?: number | null;
  status: string;
  section?: { section_name?: string; program_id?: number | null; program?: { code?: string | null } | null } | null;
  room?: { room_code?: string; building?: string | null } | null;
  faculty?: PersonNameParts | null;
}

const assignmentGroupKey = (schedule: ApiSchedule): string => instructorMeetingGroupKey({
  semesterId: schedule.semester_id,
  departmentId: schedule.department_id,
  sectionId: String(schedule.section_id ?? schedule.section?.section_name ?? ""),
  courseId: String(schedule.course_id ?? schedule.subject_id ?? ""),
  splitGroupId: schedule.split_group_id,
  isHybrid: Boolean(schedule.is_hybrid),
  preferredPattern: schedule.preferred_pattern,
});
interface AssignmentDetails {
  faculty_bookings?: ApiScheduleRecord[];
  time_grid?: TimeGridConfigInput;
  writable_program_ids?: number[] | null;
}

interface AssignmentResponse extends AssignmentDetails {
  active_semester: ApiSemester | null;
  current_department_id?: number | null;
  departments: ApiDepartment[];
  subjects: ApiSubject[];
  faculties: ApiFaculty[];
  schedules: ApiSchedule[];
}

interface AssignmentWarning {
  rule: string;
  severity: string;
  message: string;
}

interface AssignmentLoad {
  faculty_id: number;
  projected_units: number;
  basic_load: number;
  unit_ceiling: number;
  tier: LoadTier;
  tier_label: string;
  pro_bono?: boolean;
  pro_bono_units?: number;
  has_confirmed_pro_bono?: boolean;
}

interface AssignmentUpdateResponse {
  schedule: ApiSchedule;
  schedules?: ApiSchedule[];
  warnings?: AssignmentWarning[];
  load?: AssignmentLoad | null;
  released_loads?: Pick<AssignmentLoad, "faculty_id" | "projected_units" | "has_confirmed_pro_bono">[];
  message?: string;
}

interface AssignmentSchedule extends ApiSchedule {
  subject: ApiSubject;
  department: ApiDepartment;
}

const VIEW_MODE_STORAGE_KEY = "instructor-assignment:view";

type AssignmentView = "list" | "grid";

const storedViewMode = (): AssignmentView => {
  try {
    return localStorage.getItem(VIEW_MODE_STORAGE_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
};

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const ASSIGNMENT_STATUSES = [...INSTRUCTOR_ASSIGNABLE_STATUSES, "finalized"];
const isAssignmentEditable = (schedule: ApiSchedule): boolean =>
  INSTRUCTOR_ASSIGNABLE_STATUSES.some((status) => status === schedule.status)
  && !schedule.faculty_assignment_done;

const formatTime = (value: string): string => {
  const [hourValue, minuteValue] = value.split(":");
  const hour = Number(hourValue);
  const minute = Number(minuteValue);
  const suffix = hour >= 12 ? "PM" : "AM";
  const displayHour = hour % 12 || 12;
  return minute === 0 ? `${displayHour} ${suffix}` : `${displayHour}:${minuteValue} ${suffix}`;
};

const timeToMinutes = (value: string): number => {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
};

const DAY_INDEX: Record<string, number> = {
  Monday: 0,
  Tuesday: 1,
  Wednesday: 2,
  Thursday: 3,
  Friday: 4,
  Saturday: 5,
  Sunday: 6,
};

type FacultyAvailabilityFields = Pick<ApiFaculty, "availabilities" | "standard_availabilities">;

/** Default week of the employment type plus added windows; mirrors the backend rule. */
const isOutsideFacultyAvailability = (faculty: FacultyAvailabilityFields, schedule: ApiSchedule): boolean =>
  isOutsideAvailability(
    { availabilities: faculty.availabilities, standardAvailabilities: faculty.standard_availabilities },
    {
      dayIndex: DAY_INDEX[schedule.day] ?? -1,
      startMinutes: timeToMinutes(schedule.start_time),
      endMinutes: timeToMinutes(schedule.end_time),
    }
  );

const recheckAvailabilityRefusals = (refusal: RefusedInstructorConflict, faculty: FacultyAvailabilityFields | undefined, schedules: ApiSchedule[]): RefusedInstructorConflict | null => {
  if (!faculty?.standard_availabilities) return refusal;

  const remaining = refusal.violations.filter(violation => {
    if (violation.rule !== "part_time_faculty_availability") return true;
    const meeting = schedules.find(item => item.id === violation.schedule_id);
    return !meeting || isOutsideFacultyAvailability(faculty, meeting);
  });
  if (remaining.length === refusal.violations.length) return refusal;
  return remaining.length > 0 ? { ...refusal, violations: remaining } : null;
};

const getRoomName = (schedule: ApiSchedule): string =>
  schedule.mode === "online" ? "Online" : schedule.room?.room_code || "Room not set";

const getFacultyName = (schedule: ApiSchedule): string | null => {
  if (!schedule.faculty) return null;
  return formatPersonName(schedule.faculty) || null;
};

const timetableFrameClass = (scrollableTimetable: boolean): string => (scrollableTimetable
  ? "max-h-[calc(100vh-13.5rem)] overflow-auto rounded-xl bg-white"
  : "rounded-xl bg-white");

function InstructorAssignmentTimetableSkeleton({
  hasFooter,
  scrollableTimetable,
}: {
  hasFooter: boolean;
  scrollableTimetable: boolean;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" aria-busy="true" aria-label="Loading instructor assignments">
      <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50/70 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3">
          <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
          <div>
            <Skeleton className="h-4 w-64 max-w-[70vw]" />
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <Skeleton className="h-4 w-40 rounded-full" />
              <Skeleton className="h-2 w-24" />
              <Skeleton className="h-2 w-16" />
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-9 w-24 rounded-xl" />
          <Skeleton className="h-9 w-40 rounded-xl" />
          <Skeleton className="h-9 w-32 rounded-xl" />
        </div>
      </div>

      <div id="instructor-assignment-timetable" className="overflow-x-auto p-3">
        <div className={timetableFrameClass(scrollableTimetable)}>
          <WeeklyTimetableGrid
            days={DAYS}
            slotCount={slotCount()}
            minWidth={1120}
            isLoading
          >
            {[
              { id: "assignment-skeleton-1", dayIndex: 0, startSlot: 2, durationSlots: 4 },
              { id: "assignment-skeleton-2", dayIndex: 2, startSlot: 7, durationSlots: 3 },
              { id: "assignment-skeleton-3", dayIndex: 4, startSlot: 11, durationSlots: 4 },
            ].map((item) => (
              <div
                key={item.id}
                className="z-10 box-border flex h-full flex-col justify-between overflow-hidden rounded-xl border border-[#E2D9D0] bg-[#F7F4F0]/80 p-2 shadow-sm animate-pulse"
                style={{
                  gridColumn: item.dayIndex + 2,
                  gridRow: `${item.startSlot + 2} / span ${item.durationSlots}`,
                  height: `${item.durationSlots * 24 - 4}px`,
                }}
              >
                <div className="flex h-full flex-col justify-between">
                  <div>
                    <Skeleton className="mb-1.5 h-3 w-16" />
                    <Skeleton className="mb-1 h-2.5 w-24" />
                    <Skeleton className="h-2 w-12" />
                  </div>
                  <div className="mt-1 flex items-center gap-1">
                    <Skeleton className="h-3.5 w-12 rounded-full" />
                    <Skeleton className="h-3.5 w-12 rounded-full" />
                  </div>
                </div>
              </div>
            ))}
          </WeeklyTimetableGrid>
        </div>
      </div>
      {hasFooter && (
        <div className="flex justify-end border-t border-slate-200 bg-slate-50/70 px-4 py-3">
          <Skeleton className="h-9 w-32 rounded-xl" />
        </div>
      )}
    </section>
  );
}

interface ClassProgress {
  total: number;
  assigned: number;
  done: number;
}

/** One class is a section's course; its meeting blocks are assigned (and marked done) together. */
const classProgress = (rows: ApiSchedule[]): ClassProgress => {
  const classes = new Map<string, { assigned: boolean; done: boolean }>();
  for (const row of rows) {
    const key = [row.semester_id, row.section_id ?? row.section?.section_name ?? "none", row.course_id ?? row.subject_id ?? 0].join(":");
    const current = classes.get(key) ?? { assigned: true, done: true };
    classes.set(key, {
      assigned: current.assigned && row.faculty_id !== null,
      done: current.done && Boolean(row.faculty_assignment_done),
    });
  }
  const values = [...classes.values()];
  return {
    total: values.length,
    assigned: values.filter((item) => item.assigned).length,
    done: values.filter((item) => item.done).length,
  };
};

const assignmentStatusOf = ({ total, assigned, done }: ClassProgress) => {
  if (total > 0 && done === total) return { label: "Done", tone: "border-emerald-200 bg-emerald-50 text-emerald-800", Icon: Lock };
  if (total > 0 && assigned === total) return { label: "Fully assigned", tone: "border-emerald-200 bg-emerald-50 text-emerald-700", Icon: CheckCircle2 };
  if (assigned === 0) return { label: "Not started", tone: "border-slate-200 bg-slate-50 text-slate-600", Icon: Clock3 };
  return { label: "In progress", tone: "border-amber-200 bg-amber-50 text-amber-800", Icon: Clock3 };
};

function AssignmentStatusPill({ progress }: { progress: ClassProgress }) {
  const { label, tone, Icon } = assignmentStatusOf(progress);
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-bold ${tone}`}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {label}
    </span>
  );
}

function ProgressBar({ assigned, total, className = "w-36" }: { assigned: number; total: number; className?: string }) {
  const percent = total === 0 ? 0 : Math.round((assigned / total) * 100);
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <div
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label={`${assigned} of ${total} classes assigned`}
      >
        <div
          className={`h-full rounded-full transition-[width] duration-300 ${percent === 100 ? "bg-emerald-500" : "bg-[#C9952A]"}`}
          style={{ width: `${percent}%` }}
        />
      </div>
      <span className="w-9 text-right text-[11px] font-bold tabular-nums text-slate-500">{percent}%</span>
    </div>
  );
}

interface ClearSectionResponse {
  schedules_updated: number;
  courses_cleared: number;
  schedules: ApiSchedule[];
  faculties: ApiFaculty[];
}

interface InstructorAssignmentProps {
  renderWorkspaceActions?: (workspace: InstructorAssignmentActionData) => ReactNode;
  footerActions?: ReactNode;
  onWorkspaceStateChange?: (state: InstructorAssignmentWorkspaceState) => void;
  workflowGuideId?: string | null;
  onWorkflowReady?: () => void;
  refreshToken?: number;
  scrollableTimetable?: boolean;
}

export interface InstructorAssignmentWorkspaceState {
  selectedDepartmentId: number | null;
  scheduleIds: number[];
  completionScheduleIds: number[];
  allAssigned: boolean;
  assignmentDone: boolean;
}

export interface InstructorAssignmentActionData {
  workspace: InstructorAssignmentWorkspaceState;
  semesterId: number | null;
  departmentId: number | null;
  programId: number | null;
  subjects: Subject[];
  faculties: Faculty[];
  schedules: ScheduleItem[];
  bookings: ScheduleItem[];
  departments: ApiDepartment[];
  writableProgramIds: number[] | null;
  onUpdated: (schedules?: ApiSchedule[]) => void;
}

export default function InstructorAssignment({ renderWorkspaceActions, footerActions, onWorkspaceStateChange, workflowGuideId = "instructor-assignment", onWorkflowReady, refreshToken = 0, scrollableTimetable = true }: InstructorAssignmentProps = {}) {
  const { toast, confirm } = useToast();
  const user = getStoredUser() ?? {};
  const semesterCacheSuffix = useActiveSemesterCacheSuffix();
  const assignmentsCacheKey = instructorAssignmentsCacheKeyFor(user) + semesterCacheSuffix;
  const cachedAssignmentData = getCachedData<AssignmentResponse>(assignmentsCacheKey);
  const [departments, setDepartments] = useState<ApiDepartment[]>(cachedAssignmentData?.departments ?? []);
  const [subjects, setSubjects] = useState<ApiSubject[]>(cachedAssignmentData?.subjects ?? []);
  const [faculties, setFaculties] = useState<ApiFaculty[]>(cachedAssignmentData?.faculties ?? []);
  const [schedules, setSchedules] = useState<ApiSchedule[]>(cachedAssignmentData?.schedules ?? []);
  const [assignmentDetails, setAssignmentDetails] = useState<AssignmentDetails | null>(null);
  const [activeSemester, setActiveSemester] = useState<ApiSemester | null>(cachedAssignmentData?.active_semester ?? null);
  const [currentDepartmentId, setCurrentDepartmentId] = useState<number | null>(user.department_id ?? null);
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<number | null>(null);
  const [autoOpened, setAutoOpened] = useState(false);
  const [linkedDepartmentId] = useState(() => Number(new URLSearchParams(window.location.search).get("department")));
  const [selectedSection, setSelectedSection] = useState("all");
  const [facultyConflictCount, setFacultyConflictCount] = useState(0);
  const [facultyResolvedCount, setFacultyResolvedCount] = useState(0);
  const [isConflictsOpen, setIsConflictsOpen] = useState(false);
  const [conflictsRevision, setConflictsRevision] = useState(0);
  const [reloadRevision, setReloadRevision] = useState(0);
  const [viewMode, setViewMode] = useState<AssignmentView>(storedViewMode);
  const [ganttZoom, setGanttZoom] = useState<ZoomLevel>("fit");
  const [collapsedGanttDays, setCollapsedGanttDays] = useState<ReadonlySet<number>>(new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "assigned">("all");
  const [facultyAssignmentPopup, setFacultyAssignmentPopup] = useState<FacultyAssignmentPopupState | null>(null);
  const [refusedConflict, setRefusedConflict] = useState<RefusedInstructorConflict | null>(null);
  const [isLoading, setIsLoading] = useState(!hasCachedData(assignmentsCacheKey));
  const [isSaving, setIsSaving] = useState(false);
  const [savingScheduleId, setSavingScheduleId] = useState<number | null>(null);
  const [isClearingSection, setIsClearingSection] = useState(false);
  const [clearSectionTarget, setClearSectionTarget] = useState<{
    sectionIds: number[];
    name: string;
    assignedCount: number;
  } | null>(null);
  const [isReturningSections, setIsReturningSections] = useState(false);
  const [returnSectionsTarget, setReturnSectionsTarget] = useState<{ scheduleId: number; label: string }[] | null>(null);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [warnings, setWarnings] = useState<AssignmentWarning[]>([]);

  useEffect(() => {
    if (!isLoading) onWorkflowReady?.();
  }, [isLoading, onWorkflowReady]);

  useEffect(() => observeSavedInstructorAvailability(saved => {
    setFaculties(current => applySavedAssignmentAvailability(current, saved));
    setRefusedConflict(current => current?.facultyId === String(saved.faculty_id)
      ? recheckAvailabilityRefusals(current, saved, schedules)
      : current);
  }), [schedules]);

  const liveRevision = useLiveRevision(["assignments", "schedules", "faculty", "users", "approvals"]);
  const semesterRevision = useLiveRevision(["settings"], true);
  const expectedSemesterId = activeSemester?.id;
  const loadedSemesterId = useRef(expectedSemesterId);

  useEffect(() => {
    let active = true;

    const loadData = async () => {
      setIsLoading(!hasCachedData(assignmentsCacheKey));
      setError("");
      try {
        let fetchedData: AssignmentResponse | undefined;
        const data = await loadCachedData<AssignmentResponse>(assignmentsCacheKey, async () => {
          const response = await api.get<AssignmentResponse>("/instructor-assignments");
          fetchedData = response.data;
          return response.data;
        }, refreshToken > 0 || liveRevision > 0 || semesterRevision > 0 || conflictsRevision > 0 || reloadRevision > 0);

        if (!active) return;
        const nextSemesterId = data.active_semester?.id;
        if (loadedSemesterId.current !== nextSemesterId) {
          loadedSemesterId.current = nextSemesterId;
          setFacultyAssignmentPopup(null);
          setClearSectionTarget(null);
          setReturnSectionsTarget(null);
          setRefusedConflict(null);
        } else if (data === fetchedData) {
          // Keep server refusals until a fresh response confirms coverage for each affected meeting.
          setRefusedConflict(current => {
            if (!current) return current;
            const faculty = data.faculties.find(item => String(item.id) === current.facultyId);
            return recheckAvailabilityRefusals(current, faculty, data.schedules);
          });
        }
        setDepartments(data.departments);
        setSubjects(data.subjects);
        setFaculties(data.faculties);
        setSchedules(data.schedules);
        configureTimeGrid(data.time_grid);
        setAssignmentDetails({
          faculty_bookings: data.faculty_bookings,
          time_grid: data.time_grid,
          writable_program_ids: data.writable_program_ids,
        });
        setActiveSemester(data.active_semester);
        setCurrentDepartmentId(data.current_department_id ?? user.department_id ?? null);
        setLoadError("");
      } catch (failure) {
        if (!active) return;
        setLoadError(apiErrorMessage(failure, "Unable to load instructor assignment data."));
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    };

    void loadData();
    return () => {
      active = false;
    };
  }, [assignmentsCacheKey, refreshToken, user.department_id, liveRevision, semesterRevision, conflictsRevision, reloadRevision]);

  const subjectMap = useMemo(
    () => new Map(subjects.map((subject) => [Number(subject.id), subject])),
    [subjects],
  );
  const departmentMap = useMemo(
    () => new Map(departments.map((department) => [Number(department.id), department])),
    [departments],
  );

  const assignmentSchedules = useMemo<AssignmentSchedule[]>(() => schedules.flatMap((schedule) => {
    const courseId = Number(schedule.course_id ?? schedule.subject_id ?? 0);
    const subject = subjectMap.get(courseId);
    const department = departmentMap.get(Number(schedule.department_id))
      ?? (subject?.department_id != null ? departmentMap.get(Number(subject.department_id)) : null)
      ?? subject?.department
      ?? null;
    // Per class (mirrors SchedulingPolicy::courseForRow): a returned section follows its own
    // section-level assignment instead of the course-level one.
    const detached = schedule.delegation_returned_from_department_id != null;
    const teachingDepartmentId = detached ? schedule.section_teaching_department_id ?? null : subject?.teaching_department_id ?? null;
    const teachingProgramId = detached ? schedule.section_teaching_program_id ?? null : subject?.teaching_program_id ?? null;
    if (
      !subject ||
      !department ||
      schedule.instructor_assignment_visible === false ||
      // VPAA approval is the source of truth: Draft, Submitted and Dean-review rows stay out of
      // view even when they already carry a retained instructor.
      !ASSIGNMENT_STATUSES.includes(schedule.status)
    ) {
      return [];
    }
    const incoming = schedule.instructor_assignment_incoming ?? (
      Number(teachingDepartmentId ?? subject.department_id) === Number(currentDepartmentId)
      && isIncomingInstructorAssignment({
        category: (subject.course_category ?? subject.subject_category) === 'major' ? 'major' : 'minor',
        departmentId: subject.department_id,
        programId: subject.program_id,
        teachingDepartmentId,
        teachingProgramId,
      }, {
        departmentId: schedule.department_id,
        programId: schedule.section?.program_id ?? schedule.program_id,
      }, currentDepartmentId, user.role === 'program_head' ? Number(user.program_id) : null)
    );
    return incoming ? [{ ...schedule, subject, department }] : [];
  }), [currentDepartmentId, departmentMap, schedules, subjectMap, user.program_id, user.role]);

  const offeringDepartments = useMemo(() => departments
    .map((department) => {
      const departmentRows = assignmentSchedules.filter(
        (schedule) => Number(schedule.department_id) === Number(department.id),
      );
      return { department, schedules: departmentRows, progress: classProgress(departmentRows) };
    })
    .filter((item) => item.schedules.length > 0), [assignmentSchedules, departments]);
  const departmentColumns = useMemo<ColumnDef<(typeof offeringDepartments)[number]>[]>(() => [
    {
      id: "department",
      header: "Offering department",
      accessorFn: (row) => row.department.department_code,
      cell: ({ row: { original: { department } } }) => (
        <div className="flex min-w-0 items-center gap-3">
          <DepartmentLogo name={department.department_name} logo={department.logo} className="h-9 w-9" iconSize={16} />
          <div className="min-w-0">
            <div className="truncate text-sm font-bold text-slate-900">{department.department_name}</div>
            <div className="text-xs font-medium text-slate-500">{department.department_code}</div>
          </div>
        </div>
      ),
    },
    {
      id: "classes",
      header: "Classes",
      accessorFn: (row) => row.progress.total,
      meta: { align: "right", cellClassName: "tabular-nums font-semibold text-slate-700", hideBelow: "sm" },
    },
    {
      id: "pending",
      header: "Needs instructor",
      accessorFn: (row) => row.progress.total - row.progress.assigned,
      meta: { align: "right", cellClassName: "tabular-nums", hideBelow: "md" },
      cell: ({ getValue }) => (
        <span className={getValue<number>() ? "font-bold text-amber-700" : "text-slate-400"}>{getValue<number>()}</span>
      ),
    },
    {
      id: "progress",
      header: "Progress",
      accessorFn: (row) => (row.progress.total === 0 ? 0 : row.progress.assigned / row.progress.total),
      meta: { hideBelow: "lg" },
      cell: ({ row: { original: { progress } } }) => <ProgressBar assigned={progress.assigned} total={progress.total} />,
    },
    {
      id: "status",
      header: "Status",
      accessorFn: (row) => assignmentStatusOf(row.progress).label,
      cell: ({ row: { original: { progress } } }) => <AssignmentStatusPill progress={progress} />,
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Action</span>,
      enableSorting: false,
      meta: { align: "right", stopRowClick: true },
      cell: ({ row: { original: { department } } }) => (
        <button
          type="button"
          aria-label={`View ${department.department_code} timetable`}
          onClick={() => openDepartment(department.id)}
          className={buttonClass({ variant: 'infoTint', size: 'sm' })}
        >
          Open
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      ),
    },
  ], []);
  const departmentTable = useDataTable({
    data: offeringDepartments,
    columns: departmentColumns,
    pageSize: false,
    getRowId: (row) => String(row.department.id),
  });

  const overallProgress = useMemo(
    () => classProgress(offeringDepartments.flatMap((item) => item.schedules)),
    [offeringDepartments],
  );

  if (!autoOpened && selectedDepartmentId === null && !isLoading
    && offeringDepartments.some((item) => Number(item.department.id) === linkedDepartmentId)) {
    setAutoOpened(true);
    setSelectedDepartmentId(linkedDepartmentId);
  }
  const selectedDepartment = selectedDepartmentId
    ? departmentMap.get(selectedDepartmentId) ?? null
    : null;
  // A college that recalls its timetable leaves the list until re-approved; return to the list.
  if (!isLoading && selectedDepartmentId !== null && !departmentMap.has(selectedDepartmentId)) {
    setSelectedDepartmentId(null);
  }
  const departmentSchedules = useMemo(
    () => assignmentSchedules.filter(
      (schedule) => Number(schedule.department_id) === Number(selectedDepartmentId),
    ),
    [assignmentSchedules, selectedDepartmentId],
  );
  const workspace = useMemo<InstructorAssignmentWorkspaceState>(() => {
    const closedGroups = new Set(departmentSchedules
      .filter((schedule) => !INSTRUCTOR_ASSIGNABLE_STATUSES.some((status) => status === schedule.status))
      .map(assignmentGroupKey));
    const completionRows = departmentSchedules.filter((schedule) => !closedGroups.has(assignmentGroupKey(schedule)));
    return {
      selectedDepartmentId,
      scheduleIds: departmentSchedules.map((schedule) => schedule.id),
      completionScheduleIds: completionRows.map((schedule) => schedule.id),
      allAssigned: completionRows.length > 0 && completionRows.every((schedule) => schedule.faculty_id !== null),
      assignmentDone: completionRows.length > 0 && completionRows.every((schedule) => Boolean(schedule.faculty_assignment_done)),
    };
  }, [departmentSchedules, selectedDepartmentId]);
  const assignmentLocked = Boolean(renderWorkspaceActions && workspace.assignmentDone);
  useEffect(() => onWorkspaceStateChange?.(workspace), [onWorkspaceStateChange, workspace]);

  const semesterId = activeSemester ? Number(activeSemester.id) : null;
  useEffect(() => {
    if (semesterId === null || assignmentLocked) return;

    const controller = new AbortController();
    const params = { semesterId, departmentId: currentDepartmentId, signal: controller.signal };
    void fetchConflicts(params)
      .then((conflicts) => setFacultyConflictCount(
        conflicts.filter((conflict) => conflict.rule === "faculty_conflict").length,
      ))
      .catch(() => undefined);
    void fetchResolvedConflicts(params)
      .then((entries) => setFacultyResolvedCount(
        entries.filter((entry) => entry.rule === "faculty_conflict" && entry.status !== "reopened").length,
      ))
      .catch(() => undefined);

    return () => controller.abort();
  }, [semesterId, assignmentLocked, currentDepartmentId, liveRevision, reloadRevision, conflictsRevision, refreshToken, semesterRevision]);
  const sections = [...new Set(departmentSchedules.map(
    (schedule) => schedule.section?.section_name || "Unspecified section",
  ))].sort();
  const sectionSchedules = useMemo(
    () => departmentSchedules.filter((schedule) => selectedSection === "all" || schedule.section?.section_name === selectedSection),
    [departmentSchedules, selectedSection],
  );
  const visibleSchedules = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return sectionSchedules.filter((schedule) => {
      if (statusFilter === "pending" && schedule.faculty_id !== null) return false;
      if (statusFilter === "assigned" && schedule.faculty_id === null) return false;
      return query === "" || [
        schedule.subject.course_code ?? schedule.subject.subject_code,
        schedule.subject.course_name ?? schedule.subject.subject_name,
        schedule.section?.section_name,
        getRoomName(schedule),
        getFacultyName(schedule),
      ].some((field) => (field ?? "").toLowerCase().includes(query));
    });
  }, [searchQuery, sectionSchedules, statusFilter]);
  // The server checks the delegation and all meetings, including rows outside this view.
  const returnableClasses = useMemo(() => {
    const classes = new Map<string, AssignmentSchedule[]>();
    for (const schedule of sectionSchedules) {
      const key = `${schedule.section_id ?? schedule.section?.section_name ?? "none"}:${schedule.subject.id}`;
      classes.set(key, [...(classes.get(key) ?? []), schedule]);
    }
    return [...classes.values()]
      .filter((meetings) => meetings.every((meeting) => meeting.instructor_assignment_returnable === true
        && meeting.faculty_id === null && isAssignmentEditable(meeting)))
      .map((meetings) => ({
        scheduleId: Number(meetings[0].id),
        label: `${meetings[0].subject.course_code ?? meetings[0].subject.subject_code ?? "Course"} (${meetings[0].section?.section_name ?? "section"})`,
      }));
  }, [sectionSchedules]);
  const returnSectionsCount = returnSectionsTarget?.length ?? 0;
  const canReturnSelectedSections = returnSectionsTarget?.every((target) => returnableClasses
    .some((eligible) => eligible.scheduleId === target.scheduleId)) ?? false;
  const clearableSectionSchedules = sectionSchedules.filter((schedule) => (
    schedule.faculty_id !== null
    && isAssignmentEditable(schedule)
  ));
  // Section-wide clearing also reaches local courses outside this program-delegation view.
  const isCrossProgramWorkspace = Number(selectedDepartmentId) === Number(currentDepartmentId);
  const ganttSchedules = useMemo<CalendarSchedule[]>(() => filterVpaaApprovedSchedules(visibleSchedules).map((schedule) => ({
    id: schedule.id,
    status: schedule.status,
    day: schedule.day,
    start_time: schedule.start_time,
    end_time: schedule.end_time,
    meeting_type: schedule.meeting_type ?? "lecture",
    mode: schedule.mode ?? "on-site",
    course_id: schedule.course_id ?? schedule.subject_id ?? null,
    department_id: schedule.department_id,
    department: schedule.department,
    room_id: schedule.room_id ?? null,
    room: schedule.room?.room_code
      ? { id: schedule.room_id ?? 0, room_code: schedule.room.room_code, building: schedule.room.building ?? null }
      : null,
    faculty_id: schedule.faculty_id,
    faculty: schedule.faculty && schedule.faculty_id !== null
      ? { id: schedule.faculty_id, first_name: schedule.faculty.first_name ?? "", last_name: schedule.faculty.last_name ?? "" }
      : null,
    section_id: schedule.section_id ?? null,
    section: { id: schedule.section_id ?? 0, section_name: schedule.section?.section_name ?? "Unspecified section", department_id: schedule.department_id },
    course: {
      course_code: schedule.subject.course_code ?? schedule.subject.subject_code,
      course_name: schedule.subject.course_name ?? schedule.subject.subject_name,
      units: schedule.subject.units ?? undefined,
    },
  })), [visibleSchedules]);
  const ganttDays = useMemo(() => {
    const dayIndexes = ganttSchedules.some((schedule) => dayIndexOf(schedule.day) === 6)
      ? [0, 1, 2, 3, 4, 5, 6]
      : [0, 1, 2, 3, 4, 5];
    return buildGanttDays(ganttSchedules, "none", dayIndexes);
  }, [ganttSchedules]);
  const ganttStandardHours = useMemo<StandardHours>(() => {
    const opening = gridOpeningMinutes();
    return { opening, closing: opening + slotCount() * slotMinutes(), slotMinutes: slotMinutes() };
  }, []);
  const ganttTimeWindow = useMemo(
    () => buildTimeWindow(ganttStandardHours, ganttSchedules),
    [ganttStandardHours, ganttSchedules],
  );
  const ganttOverlaps = useMemo(() => findOverlaps(ganttSchedules), [ganttSchedules]);
  const ganttNow = useMemo(() => new Date(), []);
const selectedSchedule = assignmentSchedules.find(
    (schedule) => String(schedule.id) === facultyAssignmentPopup?.scheduleId,
  ) ?? null;

  const modalSubjects = useMemo<Subject[]>(() => subjects.map((subject) => ({
    id: String(subject.id),
    code: subject.course_code ?? subject.subject_code,
    name: subject.course_name ?? subject.subject_name,
    units: Number(subject.units ?? 0),
    lectureHours: Number(subject.lecture_hours ?? 0),
    labHours: Number(subject.lab_hours ?? 0),
    category: (subject.course_category ?? subject.subject_category) === "major" ? "major" : "minor",
    semester: subject.semester === "2nd" || subject.semester === "summer" ? subject.semester : "1st",
    departmentId: subject.department_id,
    teachingDepartmentId: subject.teaching_department_id ?? null,
    teachingDepartmentCode: subject.teaching_department?.department_code,
    teachingDepartmentName: subject.teaching_department?.department_name,
    teachingProgramId: subject.teaching_program_id ?? null,
    programId: subject.program_id ?? null,
    programCode: subject.program?.code ?? null,
    yearLevel: ([1, 2, 3, 4].includes(Number(subject.year_level)) ? Number(subject.year_level) : 1) as 1 | 2 | 3 | 4,
    roomTypeRequired: subject.room_type_required === "laboratory"
      || subject.room_type_required === "field"
      || subject.room_type_required === "online"
      ? subject.room_type_required
      : "lecture",
    status: subject.status ?? "active",
  })), [subjects]);

  const modalFaculties = useMemo<Faculty[]>(() => faculties.map((faculty) => ({
    id: String(faculty.id),
    name: formatPersonName(faculty),
    sortName: personSortName(faculty),
    profilePicture: faculty.profile_picture ?? null,
    employmentType: faculty.employment_type,
    departmentId: faculty.department_id,
    departmentCode: faculty.department?.department_code,
    departmentName: faculty.department?.department_name,
    programId: faculty.program_id ?? null,
    programCode: faculty.program?.code ?? null,
    maxUnits: faculty.max_units ?? undefined,
    deloadUnits: faculty.deload_units ?? undefined,
    overloadUnits: faculty.overload_units ?? undefined,
    assignedUnits: faculty.assigned_units ?? undefined,
    hasConfirmedProBono: faculty.has_confirmed_pro_bono,
    requiredUnits: faculty.required_units ?? undefined,
    unitCeiling: faculty.unit_ceiling ?? undefined,
    status: faculty.status,
    availabilities: (faculty.availabilities ?? []).map((availability, index) => ({
      id: index,
      faculty_id: faculty.id,
      ...availability,
    })),
    standardAvailabilities: faculty.standard_availabilities,
  })), [faculties]);

  const openingMinutes = gridOpeningMinutes();
  const minutesPerSlot = slotMinutes();
  const modalSchedules = useMemo<ScheduleItem[]>(() => assignmentSchedules.map((schedule) => {
    const subject = schedule.subject;
    const startMinutes = timeToMinutes(schedule.start_time);
    const endMinutes = timeToMinutes(schedule.end_time);
    return {
      id: String(schedule.id),
      semesterId: Number(schedule.semester_id),
      departmentId: Number(schedule.department_id),
      programId: schedule.section?.program_id ?? schedule.program_id ?? null,
      courseId: String(subject.id),
      subjectId: String(subject.id),
      courseCode: subject.course_code ?? subject.subject_code,
      subjectCode: subject.course_code ?? subject.subject_code,
      courseName: subject.course_name ?? subject.subject_name,
      subjectName: subject.course_name ?? subject.subject_name,
      courseType: (subject.course_category ?? subject.subject_category) === "major" ? "major" : "minor",
      subjectType: (subject.course_category ?? subject.subject_category) === "major" ? "major" : "minor",
      lectureUnits: Number(subject.lecture_hours ?? 0),
      laboratoryUnits: Number(subject.lab_hours ?? 0),
      totalUnits: Number(subject.units ?? 0),
      sectionName: schedule.section?.section_name ?? "Unspecified section",
      programCode: schedule.section?.program?.code ?? subject.program?.code ?? null,
      roomName: getRoomName(schedule),
      day: schedule.day,
      startTime: formatTime(schedule.start_time),
      endTime: formatTime(schedule.end_time),
      mode: schedule.mode ?? "on-site",
      facultyName: getFacultyName(schedule),
      facultyId: schedule.faculty_id === null ? null : String(schedule.faculty_id),
      facultyAssignmentDone: Boolean(schedule.faculty_assignment_done),
      proBono: Boolean(schedule.pro_bono && schedule.faculty_id !== null),
      delegationReturnedFromDepartmentId: schedule.delegation_returned_from_department_id ?? null,
      sectionTeachingDepartmentId: schedule.section_teaching_department_id ?? null,
      sectionTeachingProgramId: schedule.section_teaching_program_id ?? null,
      status: schedule.status as ScheduleItem["status"],
      dayIndex: DAYS.indexOf(schedule.day),
      startSlot: Math.max(0, Math.floor((startMinutes - openingMinutes) / minutesPerSlot)),
      durationSlots: Math.max(1, Math.ceil((endMinutes - startMinutes) / minutesPerSlot)),
      sectionId: String(schedule.section_id ?? schedule.section?.section_name ?? ""),
      roomId: schedule.room_id === null || schedule.room_id === undefined ? "" : String(schedule.room_id),
      isHybrid: Boolean(schedule.is_hybrid),
      preferredPattern: schedule.preferred_pattern ?? null,
      splitGroupId: schedule.split_group_id ?? null,
      meetingType: schedule.meeting_type ?? null,
      meetingIndex: schedule.meeting_index ?? 1,
    };
  }), [assignmentSchedules, minutesPerSlot, openingMinutes]);

  const bookings = useMemo(() => (assignmentDetails?.faculty_bookings ?? []).map(mapApiScheduleToItem), [assignmentDetails]);

  const changeViewMode = (next: AssignmentView) => {
    setViewMode(next);
    try {
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, next);
    } catch {
    }
  };
  const openDepartment = (departmentId: number) => {
    setSelectedDepartmentId(departmentId);
    setSelectedSection("all");
  };

  const resetConflictHelp = () => {
    setRefusedConflict(null);
  };

  const refreshAfterSemesterChange = (err: unknown): boolean => {
    if (apiErrorStatus(err) !== 409) return false;
    setFacultyAssignmentPopup(null);
    setClearSectionTarget(null);
    setReturnSectionsTarget(null);
    resetConflictHelp();
    toast.error("Active semester changed", apiErrorMessage(err, "Review the active semester before trying again."));
    publishLiveTopics(["assignments"]);
    return true;
  };

  const openAssignment = (schedule: AssignmentSchedule) => {
    if (assignmentLocked || !isAssignmentEditable(schedule)) return;
    resetConflictHelp();
    setFacultyAssignmentPopup({
      scheduleId: String(schedule.id),
      facultyId: schedule.faculty_id ? String(schedule.faculty_id) : "",
    });
    setError("");
    setWarnings([]);
  };

  const closeAssignment = () => {
    if (isSaving) return;
    setFacultyAssignmentPopup(null);
    resetConflictHelp();
  };

  const submitAssignment = async (
    schedule: AssignmentSchedule,
    facultyId: number | null
  ) => {
    if (assignmentLocked || !isAssignmentEditable(schedule)) return;
    setIsSaving(true);
    setSavingScheduleId(schedule.id);
    setError("");
    try {
      const response = await withProBonoConfirmation(confirm, (confirmation) =>
        api.patch<AssignmentUpdateResponse>(`/instructor-assignments/${schedule.id}`, {
          faculty_id: facultyId,
          expected_active_semester_id: expectedSemesterId,
          ...confirmation,
        }));
      if (!response) return;
      setWarnings(response.data.warnings ?? []);

      const load = response.data.load;
      const loads = new Map(response.data.released_loads?.map((released) => [released.faculty_id, released]));
      if (load) loads.set(load.faculty_id, load);
      const nextFaculties = faculties.map((faculty) => {
        const updatedLoad = loads.get(faculty.id);
        return updatedLoad ? {
          ...faculty,
          assigned_units: updatedLoad.projected_units,
          has_confirmed_pro_bono: updatedLoad.has_confirmed_pro_bono ?? faculty.has_confirmed_pro_bono,
        } : faculty;
      });

      const updatedSchedules = response.data.schedules ?? [response.data.schedule];
      const updatedScheduleMap = new Map(updatedSchedules.map((updated) => [updated.id, updated]));
      const nextSchedules = schedules.map((current) => updatedScheduleMap.get(current.id)
        ?? (load?.pro_bono && current.faculty_id === load.faculty_id && current.pro_bono
          ? { ...current, pro_bono: false }
          : current));

      setFaculties(nextFaculties);
      setSchedules(nextSchedules);
      setCachedData<AssignmentResponse>(assignmentsCacheKey, {
        active_semester: activeSemester,
        current_department_id: currentDepartmentId,
        departments,
        subjects,
        faculties: nextFaculties,
        schedules: nextSchedules,
        ...assignmentDetails,
      });

      invalidateAssignmentDependents();
      setFacultyAssignmentPopup(null);
      resetConflictHelp();
      if (facultyId !== null && load?.pro_bono) {
        toast.warning(
          "Assigned as Pro-Bono",
          response.data.message ?? "This class fills the instructor's remaining units.",
        );
      } else {
        toast.success(
          facultyId === null ? "Instructor Removed" : "Instructor Assigned",
          facultyId === null
            ? "The instructor assignment was removed successfully."
            : "The instructor was assigned successfully.",
        );
      }
    } catch (err) {
      if (refreshAfterSemesterChange(err)) return;
      const violations = facultyId === null ? [] : instructorConflictsFrom(err);
      if (violations.length > 0 && facultyId !== null) {
        resetConflictHelp();
        setRefusedConflict({ scheduleId: String(schedule.id), facultyId: String(facultyId), violations });
        if (facultyAssignmentPopup?.scheduleId !== String(schedule.id)) {
          setFacultyAssignmentPopup({ scheduleId: String(schedule.id), facultyId: String(facultyId) });
          return;
        }
      }

      setError(apiErrorMessage(err, "Unable to assign the instructor. Please try again."));
    } finally {
      setIsSaving(false);
      setSavingScheduleId(null);
    }
  };

  const saveAssignment = () => {
    if (!selectedSchedule || !facultyAssignmentPopup?.facultyId) {
      setError("Select an instructor before saving.");
      return;
    }

    const facultyId = Number(facultyAssignmentPopup.facultyId);
    void submitAssignment(selectedSchedule, facultyId);
  };

  const removeAssignment = () => {
    if (!selectedSchedule?.faculty_id) return;
    void submitAssignment(selectedSchedule, null);
  };

  const departmentClassTotals = useMemo(() => {
    const assignedByClass = new Map<string, boolean>();
    const displayedSchedules = viewMode === "grid" ? filterVpaaApprovedSchedules(departmentSchedules) : departmentSchedules;
    for (const schedule of displayedSchedules) {
      const key = [
        schedule.semester_id,
        schedule.section_id ?? schedule.section?.section_name ?? "none",
        schedule.subject.id,
      ].join(":");
      assignedByClass.set(key, (assignedByClass.get(key) ?? true) && schedule.faculty_id !== null);
    }
    const total = assignedByClass.size;
    const assigned = [...assignedByClass.values()].filter(Boolean).length;
    return { total, assigned };
  }, [departmentSchedules, viewMode]);
  const assignFromWorklist = (scheduleId: number, facultyId: number | null) => {
    const schedule = assignmentSchedules.find((item) => Number(item.id) === scheduleId);
    if (!schedule || assignmentLocked) return;
    setError("");
    setWarnings([]);
    void submitAssignment(schedule, facultyId);
  };
  const invalidateAssignmentDependents = () => {
    invalidateCacheGroups("faculty", "schedules", "dashboards");
    publishLiveTopics(["schedules"]);
  };

  const updateWorkspace = (updated?: ApiSchedule[]) => {
    if (updated) {
      const byId = new Map(updated.map((schedule) => [schedule.id, schedule]));
      setSchedules((current) => current.map((schedule) => {
        const next = byId.get(schedule.id);
        return next ? { ...schedule, ...next } : schedule;
      }));
      invalidateAssignmentDependents();
      if (updated.some((row) => schedules.find((schedule) => schedule.id === row.id)?.faculty_id !== row.faculty_id)) {
        setReloadRevision((revision) => revision + 1);
      }
      return;
    }
    setReloadRevision((revision) => revision + 1);
  };

  const requestClearSection = () => {
    if (assignmentLocked || isCrossProgramWorkspace) return;
    const sectionIds = [...new Set(
      clearableSectionSchedules.map((schedule) => Number(schedule.section_id ?? 0)).filter((id) => id > 0),
    )];
    if (sectionIds.length === 0) return;
    setClearSectionTarget({
      sectionIds,
      name: selectedSection === "all" ? "all sections" : selectedSection,
      assignedCount: clearableSectionSchedules.length,
    });
  };

  const clearSectionInstructors = async () => {
    if (!clearSectionTarget || isClearingSection || assignmentLocked || isCrossProgramWorkspace) return;
    setIsClearingSection(true);
    setError("");
    try {
      const response = await api.post<ClearSectionResponse>("/instructor-assignments/clear", {
        section_ids: clearSectionTarget.sectionIds,
        expected_active_semester_id: expectedSemesterId,
      });
      const updatedScheduleMap = new Map(response.data.schedules.map((schedule) => [schedule.id, schedule]));
      const updatedFacultyMap = new Map(response.data.faculties.map((faculty) => [faculty.id, faculty]));
      const nextSchedules = schedules.map((schedule) => updatedScheduleMap.get(schedule.id) ?? schedule);
      const nextFaculties = faculties.map((faculty) => updatedFacultyMap.get(faculty.id) ?? faculty);

      setSchedules(nextSchedules);
      setFaculties(nextFaculties);
      setCachedData<AssignmentResponse>(assignmentsCacheKey, {
        active_semester: activeSemester,
        current_department_id: currentDepartmentId,
        departments,
        subjects,
        faculties: nextFaculties,
        schedules: nextSchedules,
        ...assignmentDetails,
      });
      setClearSectionTarget(null);
      toast.success(
        "Instructors Cleared",
        `${response.data.courses_cleared} course ${response.data.courses_cleared === 1 ? "assignment was" : "assignments were"} cleared for ${clearSectionTarget.name}.`,
      );
      invalidateAssignmentDependents();
    } catch (err) {
      if (!refreshAfterSemesterChange(err)) {
        setError(apiErrorMessage(err, "Unable to clear the section's instructors. Please try again."));
      }
    } finally {
      setIsClearingSection(false);
    }
  };

  const returnUnassignedSections = async () => {
    if (isReturningSections || assignmentLocked || !returnSectionsTarget || !canReturnSelectedSections) return;
    setIsReturningSections(true);
    setError("");
    try {
      const response = await api.post<{ schedules: ApiSchedule[]; sections_returned: number; message: string }>(
        "/instructor-assignments/return-sections",
        { schedule_ids: returnSectionsTarget.map((item) => item.scheduleId), expected_active_semester_id: expectedSemesterId },
      );
      // Returned rows carry the return mark, which drops them from this workspace.
      const updatedScheduleMap = new Map(response.data.schedules.map((schedule) => [schedule.id, schedule]));
      const nextSchedules = schedules.map((schedule) => updatedScheduleMap.get(schedule.id) ?? schedule);
      setSchedules(nextSchedules);
      setCachedData<AssignmentResponse>(assignmentsCacheKey, {
        active_semester: activeSemester,
        current_department_id: currentDepartmentId,
        departments,
        subjects,
        faculties,
        schedules: nextSchedules,
        ...assignmentDetails,
      });
      setReturnSectionsTarget(null);
      toast.success("Sections Returned", response.data.message);
      invalidateCacheGroups("assignments", "courses");
      invalidateAssignmentDependents();
      publishLiveTopics(["assignments", "courses"]);
    } catch (err) {
      if (!refreshAfterSemesterChange(err)) {
        setError(apiErrorMessage(err, "Unable to return the sections. Please try again."));
        setReturnSectionsTarget(null);
      }
    } finally {
      setIsReturningSections(false);
    }
  };

  const handlePopupFacultyChange = (facultyId: string) => {
    if (!facultyAssignmentPopup) return;
    setFacultyAssignmentPopup({ ...facultyAssignmentPopup, facultyId });
    setError("");
  };

  const facultiesById = useMemo(() => new Map(faculties.map((faculty) => [String(faculty.id), faculty])), [faculties]);
  const assignmentSchedulesById = useMemo(
    () => new Map(assignmentSchedules.map((schedule) => [String(schedule.id), schedule])), [assignmentSchedules],
  );
  const schedulesByFaculty = useMemo(() => {
    const grouped = new Map<string, ApiSchedule[]>();
    for (const schedule of schedules) {
      if (schedule.faculty_id == null) continue;
      const id = String(schedule.faculty_id);
      const booked = grouped.get(id);
      if (booked) booked.push(schedule);
      else grouped.set(id, [schedule]);
    }
    return grouped;
  }, [schedules]);

  const checkModalFacultyConflict = useCallback((facultyId: string, scheduleId: string): string | null => {
    const faculty = facultiesById.get(facultyId);
    const schedule = assignmentSchedulesById.get(scheduleId);
    if (!faculty || !schedule) return null;

    if (isOutsideFacultyAvailability(faculty, schedule)) {
      return availabilityWarningMessage(formatPersonName(faculty));
    }

    const start = timeToMinutes(schedule.start_time);
    const end = timeToMinutes(schedule.end_time);
    const conflict = schedulesByFaculty.get(facultyId)?.find((item) => (
      String(item.id) !== scheduleId
      && Number(item.semester_id) === Number(schedule.semester_id)
      && item.day === schedule.day
      && start < timeToMinutes(item.end_time)
      && timeToMinutes(item.start_time) < end
    ));

    if (!conflict) return null;

    const conflictSubject = subjectMap.get(Number(conflict.course_id ?? conflict.subject_id ?? 0));
    const code = conflictSubject?.course_code ?? conflictSubject?.subject_code;
    const title = conflictSubject?.course_name ?? conflictSubject?.subject_name;
    const course = code ? (title ? `${code} (${title})` : code) : title ?? "another course";
    const section = conflict.section?.section_name;
    return `Instructor already teaches ${course}${section ? ` for ${section}` : ""} on ${conflict.day}, ${formatTime(conflict.start_time)} – ${formatTime(conflict.end_time)}.`;
  }, [assignmentSchedulesById, facultiesById, schedulesByFaculty, subjectMap]);

  const worklistClasses = useMemo<WorklistClass[]>(() => {
    const grouped = new Map<string, AssignmentSchedule[]>();
    const lockedGroups = new Set(departmentSchedules.filter((schedule) => !isAssignmentEditable(schedule)).map(assignmentGroupKey));
    for (const schedule of visibleSchedules) {
      const key = assignmentGroupKey(schedule);
      grouped.set(key, [...(grouped.get(key) ?? []), schedule]);
    }

    return [...grouped.entries()].map(([key, meetings]) => {
      const [primary] = meetings;
      // Per class: a returned section handed here on its own is judged by its own assignment.
      const subject = subjectForSchedule(modalSubjects.find((item) => item.id === String(primary.subject.id)), {
        delegationReturnedFromDepartmentId: primary.delegation_returned_from_department_id ?? null,
        sectionTeachingDepartmentId: primary.section_teaching_department_id ?? null,
        sectionTeachingProgramId: primary.section_teaching_program_id ?? null,
      }) ?? null;
      const eligible = eligibleFacultiesForSubject(
        modalFaculties,
        subject,
        Number(primary.department_id),
      );
      const requiredProgramId = requiredTeachingProgramId(subject);

      return {
        key,
        scheduleId: primary.id,
        courseCode: primary.subject.course_code ?? primary.subject.subject_code,
        courseName: primary.subject.course_name ?? primary.subject.subject_name,
        units: Number(primary.subject.units ?? 0),
        sectionName: primary.section?.section_name ?? "Unspecified section",
        facultyId: primary.faculty_id,
        facultyName: getFacultyName(primary),
        proBono: meetings.some((meeting) => meeting.faculty_id === primary.faculty_id && meeting.pro_bono),
        locked: Boolean(assignmentLocked) || lockedGroups.has(key),
        meetings: meetings
          .slice()
          .sort((left, right) => DAYS.indexOf(left.day) - DAYS.indexOf(right.day))
          .map((meeting) => ({
            id: meeting.id,
            day: meeting.day,
            startTime: formatTime(meeting.start_time),
            endTime: formatTime(meeting.end_time),
            roomName: getRoomName(meeting),
          })),
        eligible: eligible.map((faculty) => ({
          id: Number(faculty.id),
          name: faculty.name,
          employmentType: faculty.employmentType,
          conflict: checkModalFacultyConflict(faculty.id, String(primary.id))
            ? "already scheduled"
            : null,
          loadNote: faculty.assignedUnits != null && faculty.unitCeiling != null && Number(faculty.id) !== primary.faculty_id
            ? proBonoOptionNote(faculty.assignedUnits, faculty.unitCeiling, Number(primary.subject.units ?? 0), faculty.hasConfirmedProBono)
            : null,
        })),
        restrictionNote: requiredProgramId === null
          ? null
          : `Only ${subject?.programCode ?? "the assigned"} program instructors can teach this course.`,
      };
    }).sort((left, right) => left.courseCode.localeCompare(right.courseCode));
  }, [assignmentLocked, checkModalFacultyConflict, departmentSchedules, modalFaculties, modalSubjects, visibleSchedules]);

  const popupConflictWarning = facultyAssignmentPopup?.facultyId
    ? checkModalFacultyConflict(facultyAssignmentPopup.facultyId, facultyAssignmentPopup.scheduleId)
      ?? (refusedConflict?.scheduleId === facultyAssignmentPopup.scheduleId
        && refusedConflict.facultyId === facultyAssignmentPopup.facultyId
        ? [...new Set(refusedConflict.violations.map(violation => violation.message.trim()))].join(" ")
        : "")
    : "";
  useWorkflowGuide({
    id: workflowGuideId ?? 'instructor-assignment', isReady: !isLoading && workflowGuideId !== null,
    mission: workflowGuideId === 'cross-department-assignment' ? 'Cover Delegated Courses' : 'Staff the Classes',
    variant: loadError || error ? 'unavailable' : facultyAssignmentPopup ? 'assignment-dialog' : `${selectedDepartment ? 'department' : 'overview'}-${viewMode}-${assignmentLocked ? 'locked' : 'open'}`,
    steps: () => {
      if (loadError) return [{ id: 'unavailable', element: '#instructor-assignment-page', title: 'Instructor assignments are unavailable', description: 'Use Retry to load the assignment workspace again.' }];
      if (facultyAssignmentPopup) return [{ id: 'assignment-dialog', element: '[aria-labelledby="faculty-modal-title"]', title: 'Review the instructor assignment', description: 'Review eligible instructors, meetings and conflict messages. The form’s normal save action persists the assignment; finishing help does not choose or save an instructor.' }];
      if (error) return [{ id: 'unavailable', element: '#instructor-assignment-page', title: 'Review the assignment message', description: 'The page reports a loading or assignment error. Check that message and reload to retry unavailable data. Help does not retry or save an instructor assignment.' }];
      if (!selectedDepartment && offeringDepartments.length === 0) return [{ id: 'empty', element: '#instructor-assignment-overview', title: 'No approved classes are available', description: 'Courses assigned to your department appear here automatically once the offering department’s timetable is approved by the VPAA. There is no instructor assignment to perform yet.' }];
      return [
        ...(!selectedDepartment ? [
          { id: 'overview', element: '#instructor-assignment-overview', title: 'Review incoming teaching work', description: 'The overview counts approved classes offered to your department and their instructor assignment status.' },
          { id: 'open-department', element: '[data-tour="department-card"]', action: 'click' as const, isSatisfied: () => document.querySelector('#instructor-assignment-workspace') !== null, taskHint: 'Open a department to review its classes.', title: 'Choose a source department', description: 'Choose the department whose approved timetable contains the courses your instructors will teach. Opening it does not change assignments.' },
        ] : []),
        { id: 'section', element: '#assignment-section-filter', title: 'Review one section or all sections', description: 'The Section filter limits the workspace to the selected section. Your current filter can stay unchanged while you review help.' },
        { id: 'status', element: '#assignment-status-filter', title: 'Find classes needing an instructor', description: 'Needs instructor shows unassigned classes; Assigned reviews existing assignments. If nothing matches, clear the search, section or status filters.' },
        { id: 'assign', element: viewMode === 'list' ? '#instructor-assignment-worklist' : '#instructor-assignment-timetable', title: assignmentLocked ? 'Assignments are locked' : viewMode === 'list' ? 'Review instructor choices' : 'Review the timetable', description: assignmentLocked ? 'This timetable is marked done and its assignments are locked. Use the normal Reassignment action when available to reopen it. Help does not unlock or change assignments.' : viewMode === 'list' ? 'Each row shows eligible instructors. Choosing one saves immediately, so review the choice carefully outside this guide. Locked rows cannot be edited; No eligible instructor means the course has no available matching faculty. All assigned classes remain reviewable with the Assigned or All classes filter.' : 'Grid preserves your saved view. Select a class outside this guide to review its eligible instructors and conflicts in the assignment dialog. Locked classes cannot be changed. Switch to List when you prefer row-based review; choosing an instructor there saves immediately.' },
      ];
    },
  });
  if (isLoading && selectedDepartmentId !== null) {
    return (
      <InstructorAssignmentTimetableSkeleton
        hasFooter={Boolean(footerActions)}
        scrollableTimetable={scrollableTimetable}
      />
    );
  }

  if (isLoading) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading instructor assignments">
        <header id="instructor-assignment-overview" className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:grid-cols-[1.3fr_1fr]">
          <div className="flex items-start gap-3">
            <Skeleton className="h-11 w-11 flex-shrink-0 rounded-xl" />
            <div className="flex-1">
              <Skeleton className="h-3 w-36" />
              <Skeleton className="mt-2 h-4 w-56 max-w-full" />
              <Skeleton className="mt-2 h-3 w-full max-w-xl" />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <Skeleton className="h-[4.25rem] rounded-xl" />
            <Skeleton className="h-[4.25rem] rounded-xl" />
            <Skeleton className="h-[4.25rem] rounded-xl" />
          </div>
        </header>

        <section>
          <div id="instructor-assignment-departments" className="mb-3 flex items-end justify-between gap-3">
            <div>
              <Skeleton className="h-5 w-48" />
              <Skeleton className="mt-2 h-3 w-96 max-w-full" />
            </div>
            <Skeleton className="h-4 w-24" />
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index} className="flex items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-b-0">
                <Skeleton className="h-9 w-9 rounded-lg" />
                <Skeleton className="h-4 w-40" />
                <Skeleton className="ml-auto h-4 w-24" />
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  if (loadError) {
    return <div id="instructor-assignment-page"><LoadErrorBanner message={loadError} onRetry={() => setReloadRevision(revision => revision + 1)} /></div>;
  }

  return (
    <div id="instructor-assignment-page" className={selectedDepartment ? "space-y-3" : "space-y-6"}>
      {!selectedDepartment && (
        <header id="instructor-assignment-overview" className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl border border-[#C9952A]/25 bg-[#C9952A]/10 text-[#4e0a10]">
                <CalendarDays className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-extrabold text-slate-900">Delegated teaching</h2>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200/80 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                    {activeSemester ? `${activeSemester.semester} Semester · AY ${activeSemester.academic_year}` : "No active semester selected"}
                  </span>
                </div>
                <p className="mt-1 max-w-xl text-xs font-medium leading-relaxed text-slate-500">
                  Assign your instructors to courses other departments have handed to you.
                </p>
                <p className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Classes appear automatically once the offering department&apos;s timetable is VPAA-approved.
                </p>
                {workflowGuideId === "instructor-assignment" && <WorkflowGuideButton guideId="instructor-assignment" />}
              </div>
            </div>

            <dl className="grid grid-cols-3 gap-2 lg:w-[26rem] lg:flex-shrink-0">
              {[
                { label: "Departments", value: offeringDepartments.length, tone: "text-slate-900", accent: "bg-slate-300" },
                { label: "Needs instructor", value: overallProgress.total - overallProgress.assigned, tone: "text-amber-700", accent: "bg-[#C9952A]" },
                { label: "Assigned", value: overallProgress.assigned, tone: "text-emerald-700", accent: "bg-emerald-500" },
              ].map(({ label, value, tone, accent }) => (
                <div key={label} className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2.5">
                  <span className={`absolute inset-y-0 left-0 w-0.5 ${accent}`} aria-hidden="true" />
                  <dt className="truncate text-[9px] font-bold uppercase tracking-wider text-slate-500">{label}</dt>
                  <dd className={`mt-0.5 text-xl font-black tabular-nums ${tone}`}>{value}</dd>
                </div>
              ))}
            </dl>
          </div>
          {overallProgress.total > 0 && (
            <div className="flex flex-col gap-1.5 border-t border-slate-100 px-4 py-2.5 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
              <span className="text-[11px] font-bold text-slate-600">
                {overallProgress.assigned} of {overallProgress.total} classes staffed
              </span>
              <ProgressBar assigned={overallProgress.assigned} total={overallProgress.total} className="w-full sm:max-w-md sm:flex-1" />
            </div>
          )}
        </header>
      )}

      {error && !selectedSchedule && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
          {error}
        </div>
      )}

      {warnings.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-800">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="text-sm font-bold">Assignment saved with a warning</p>
              {warnings.map((warning) => (
                <p key={warning.rule + warning.message} className="text-xs font-semibold">
                  {warning.message}
                </p>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setWarnings([])}
              className="text-xs font-bold text-amber-700 hover:text-amber-900"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {!selectedDepartment ? (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div id="instructor-assignment-departments" className="flex flex-col gap-1 border-b border-slate-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">Offering departments</h2>
              <p className="text-xs font-medium text-slate-500">Open a department&apos;s approved timetable to staff the courses assigned to you.</p>
            </div>
            <span className="whitespace-nowrap text-xs font-bold text-slate-500">
              {offeringDepartments.length} {offeringDepartments.length === 1 ? "department" : "departments"}
            </span>
          </div>

          {offeringDepartments.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-14 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 text-slate-400">
                <ShieldCheck className="h-6 w-6" aria-hidden="true" />
              </div>
              <h3 className="mt-3 text-sm font-black text-[#4e0a10]">No approved classes yet.</h3>
              <p className="mt-1 max-w-md text-xs font-medium leading-relaxed text-slate-500">
                Courses assigned to your department appear here automatically once the offering department&apos;s timetable is approved by the VPAA.
                Draft, submitted and Dean-reviewed schedules stay hidden.
              </p>
            </div>
          ) : (
            <DataTable
              table={departmentTable}
              variant="embedded"
              density="compact"
              ariaLabel="Departments with approved schedules"
              onRowClick={(row) => openDepartment(row.department.id)}
              getRowAttributes={() => ({ 'data-tour': 'department-card' })}
            />
          )}
        </section>
      ) : (
        <section id="instructor-assignment-workspace" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col gap-3 border-b border-slate-200 bg-white px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setSelectedDepartmentId(null)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition-colors hover:border-[#C9952A] hover:text-[#4e0a10]"
                aria-label="Back to departments"
                title="Back to departments"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <div>
                <h2 className="flex items-center gap-2 text-base font-black text-[#4e0a10]">
                  <CalendarDays className="h-4 w-4 text-[#C9952A]" />
                  {offeringDepartments.length > 1 ? (
                    <>
                      <label className="sr-only" htmlFor="assignment-department-switcher">Source department</label>
                      <select
                        id="assignment-department-switcher"
                        value={String(selectedDepartment.id)}
                        onChange={(event) => openDepartment(Number(event.target.value))}
                        className="-ml-1 rounded-lg border border-transparent bg-transparent py-0.5 pl-1 pr-6 text-base font-black text-[#4e0a10] outline-none transition-colors hover:border-slate-200 focus:border-[#C9952A]"
                      >
                        {offeringDepartments.map(({ department }) => (
                          <option key={department.id} value={department.id}>
                            {department.department_code}
                          </option>
                        ))}
                      </select>
                      Instructor Assignment
                    </>
                  ) : (
                    `${selectedDepartment.department_code} Instructor Assignment`
                  )}
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-semibold text-slate-500">
                  {activeSemester && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-200/80 bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-900">
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                      {activeSemester.semester} Semester &bull; AY {activeSemester.academic_year}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" /> VPAA-approved
                  </span>
                  <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#C9952A]" /> Needs instructor</span>
                  <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-emerald-600" /> Assigned</span>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {assignmentDetails && renderWorkspaceActions?.({
                workspace, semesterId, departmentId: currentDepartmentId,
                programId: user.role === 'program_head' && user.program_id != null ? Number(user.program_id) : null,
                subjects: modalSubjects, faculties: modalFaculties, schedules: modalSchedules,
                bookings, departments, writableProgramIds: assignmentDetails.writable_program_ids ?? null,
                onUpdated: updateWorkspace,
              })}
              {workflowGuideId === 'instructor-assignment' && <WorkflowGuideButton guideId="instructor-assignment" />}
              <div className="flex h-9 items-center gap-2.5 rounded-xl bg-[#4e0a10] px-3 text-xs font-bold text-[#E8D5C4]">
                <span>{departmentClassTotals.assigned} of {departmentClassTotals.total} classes assigned</span>
                <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-white/15 sm:block" aria-hidden="true">
                  <span
                    className="block h-full rounded-full bg-[#C9952A] transition-[width] duration-300"
                    style={{ width: `${departmentClassTotals.total === 0 ? 0 : Math.round((departmentClassTotals.assigned / departmentClassTotals.total) * 100)}%` }}
                  />
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-2 border-b border-slate-200 bg-slate-50/60 px-4 py-2.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-auto">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <label className="sr-only" htmlFor="assignment-search">Search classes</label>
                <input
                  id="assignment-search"
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search course, section, room, instructor"
                  className="h-9 w-full rounded-xl border border-slate-200 bg-white pl-8 pr-3 text-xs font-semibold text-slate-700 outline-none transition-colors focus:border-[#C9952A] focus:ring-2 focus:ring-[#C9952A]/20 sm:w-64"
                />
              </div>
              <label className="sr-only" htmlFor="assignment-status-filter">Assignment status</label>
              <select
                id="assignment-status-filter"
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}
                className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 outline-none focus:border-[#C9952A]"
              >
                <option value="all">All classes</option>
                <option value="pending">Needs instructor</option>
                <option value="assigned">Assigned</option>
              </select>
              <label className="sr-only" htmlFor="assignment-section-filter">Section</label>
              <select
                id="assignment-section-filter"
                value={selectedSection}
                onChange={(event) => setSelectedSection(event.target.value)}
                disabled={assignmentLocked}
                className="h-9 min-w-40 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 outline-none focus:border-[#C9952A]"
              >
                <option value="all">All sections</option>
                {sections.map((section) => <option key={section}>{section}</option>)}
              </select>
              <button
                type="button"
                onClick={requestClearSection}
                disabled={Boolean(assignmentLocked) || isSaving || isClearingSection || isCrossProgramWorkspace || clearableSectionSchedules.length === 0}
                className="inline-flex h-9 items-center gap-2 rounded-xl border border-red-200 bg-white px-3 text-xs font-bold text-red-700 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                title={isCrossProgramWorkspace
                  ? "Remove cross-program instructor assignments individually to preserve local assignments."
                  : selectedSection === "all"
                  ? "Remove every instructor assignment you can manage in all sections"
                  : "Remove every instructor assignment you can manage in this section"}
              >
                <UserMinus className="h-4 w-4" />
                {selectedSection === "all" ? "Clear All Instructors" : "Clear Instructor"}
              </button>
              <button
                type="button"
                onClick={() => setReturnSectionsTarget(returnableClasses)}
                disabled={Boolean(assignmentLocked) || isSaving || isReturningSections || returnableClasses.length === 0}
                className="inline-flex h-9 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                title="Return explicitly delegated sections without an instructor to the offering program or department."
              >
                <Undo2 className="h-4 w-4" />
                Return Unassigned ({returnableClasses.length})
              </button>
              {activeSemester && !assignmentLocked && (
                <button
                  type="button"
                  onClick={() => setIsConflictsOpen(true)}
                  className={`inline-flex h-9 items-center gap-2 rounded-xl border px-3 text-xs font-bold transition-colors ${
                    facultyConflictCount > 0
                      ? "border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                      : facultyResolvedCount > 0
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                        : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                  }`}
                  title={facultyConflictCount > 0
                    ? "An instructor is booked for two classes at the same time"
                    : "No instructor is double-booked this semester"}
                >
                  {facultyConflictCount > 0 ? <AlertTriangle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
                  Instructor Conflicts
                  {facultyConflictCount > 0 && (
                    <span className="rounded-full bg-red-600 px-1.5 text-[10px] font-black leading-4 text-white">
                      {facultyConflictCount} open
                    </span>
                  )}
                  {facultyResolvedCount > 0 && (
                    <span className="rounded-full bg-emerald-600 px-1.5 text-[10px] font-black leading-4 text-white">
                      {facultyResolvedCount} resolved
                    </span>
                  )}
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 self-start rounded-xl border border-slate-200 bg-white p-0.5 lg:self-auto">
              {([
                { id: "list" as const, label: "List", Icon: LayoutList },
                { id: "grid" as const, label: "Grid", Icon: CalendarRange },
              ]).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => changeViewMode(id)}
                  aria-pressed={viewMode === id}
                  className={`selection-indicator inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-black transition-colors ${
                    viewMode === id
                      ? "shadow-sm"
                      : "text-slate-500 hover:text-slate-700"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
            </div>
          </div>

          {viewMode === "list" ? (
            <div id="instructor-assignment-worklist" className="max-h-[calc(100vh-16rem)] overflow-y-auto p-3">
              <AssignmentWorklist
                classes={worklistClasses}
                busyScheduleId={isSaving && facultyAssignmentPopup === null ? savingScheduleId : null}
                onAssign={assignFromWorklist}
                emptyMessage={departmentSchedules.length === 0
                  ? "No classes from this department need your instructors."
                  : "No class matches these filters."}
              />
            </div>
          ) : (
          <div id="instructor-assignment-timetable" className="p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <select
                aria-label="Timeline zoom"
                value={ganttZoom}
                onChange={(event) => setGanttZoom(event.target.value as ZoomLevel)}
                className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700"
              >
                <option value="fit">Fit</option>
                <option value="normal">1×</option>
                <option value="wide">2×</option>
              </select>
              <span className="ml-auto text-xs font-semibold text-slate-500">
                {assignmentLocked ? "Assignments are locked." : "Select a class to assign its instructor."}
              </span>
            </div>
            <MasterGantt
              days={ganttDays}
              timeWindow={ganttTimeWindow}
              standardHours={ganttStandardHours}
              groupBy="none"
              zoom={ganttZoom}
              density="compact"
              highlightAssigned
              overlaps={ganttOverlaps}
              collapsedDays={collapsedGanttDays}
              onToggleDay={(day) => setCollapsedGanttDays((current) => {
                const next = new Set(current);
                if (next.has(day)) next.delete(day);
                else next.add(day);
                return next;
              })}
              onSelect={(calendarSchedule) => {
                const schedule = visibleSchedules.find((item) => item.id === calendarSchedule.id);
                if (schedule) openAssignment(schedule);
              }}
              now={ganttNow}
              className={scrollableTimetable ? "max-h-[calc(100vh-16rem)]" : undefined}
            />
          </div>
          )}
          {footerActions && (
            <div className="flex justify-end border-t border-slate-200 bg-slate-50/70 px-4 py-3">
              {footerActions}
            </div>
          )}
        </section>
      )}

      <FacultyModal
        facultyAssignmentPopup={facultyAssignmentPopup}
        facultyActionSlotId={isSaving && facultyAssignmentPopup ? facultyAssignmentPopup.scheduleId : null}
        schedules={modalSchedules}
        popupConflictWarning={popupConflictWarning}
        popupValidationError={error}
        setFacultyAssignmentPopup={(value) => {
          if (isSaving) return;
          setFacultyAssignmentPopup(value);
          if (value === null) closeAssignment();
        }}
        handlePopupFacultyChange={handlePopupFacultyChange}
        handleAssignFaculty={(event) => {
          event.preventDefault();
          saveAssignment();
        }}
        handleRemoveFaculty={removeAssignment}
        canManageScheduleFaculty={(schedule) => !assignmentLocked
          && INSTRUCTOR_ASSIGNABLE_STATUSES.includes(schedule.status)
          && !schedule.facultyAssignmentDone}
        getFacultyRestrictionMessage={() => "Only the assigned teaching department can change this instructor."}
        checkFacultyConflict={checkModalFacultyConflict}
        subjects={modalSubjects}
        faculties={modalFaculties}
      />

      <ConfirmModal
        appearance="workflow"
        isOpen={clearSectionTarget !== null}
        eyebrow="Section Instructor Assignment"
        title="Clear all instructors?"
        message={clearSectionTarget
          ? `Remove all ${clearSectionTarget.assignedCount} assigned course sessions/components from ${clearSectionTarget.name}? Timetable placements and approval status will remain unchanged.`
          : ""}
        confirmLabel="Clear Instructors"
        variant="danger"
        isConfirming={isClearingSection}
        onConfirm={clearSectionInstructors}
        onCancel={() => !isClearingSection && setClearSectionTarget(null)}
      />

      <ConfirmModal
        appearance="workflow"
        isOpen={returnSectionsTarget !== null}
        eyebrow="Cross-Department Assignment"
        title="Return unassigned sections?"
        message={canReturnSelectedSections
          ? `Return ${returnSectionsCount} ${returnSectionsCount === 1 ? "section" : "sections"} to the offering timetable: ${returnSectionsTarget?.slice(0, 8).map((item) => item.label).join(", ")}${returnSectionsCount > 8 ? ` and ${returnSectionsCount - 8} more` : ""}.`
          : "The eligible sections changed. Close this dialog and review the updated list."}
        confirmLabel="Return Sections"
        variant="warning"
        isConfirming={isReturningSections}
        confirmDisabled={!canReturnSelectedSections || Boolean(assignmentLocked)}
        onConfirm={returnUnassignedSections}
        onCancel={() => !isReturningSections && setReturnSectionsTarget(null)}
      />

      {isConflictsOpen && (
        <ResolveConflictModal
          isOpen
          onClose={() => setIsConflictsOpen(false)}
          semesterId={activeSemester ? Number(activeSemester.id) : null}
          departmentId={currentDepartmentId}
          rules={FACULTY_CONFLICT_ONLY}
          initialTab={facultyConflictCount > 0 ? "open" : "resolved"}
          onResolved={() => setConflictsRevision((revision) => revision + 1)}
        />
      )}
    </div>
  );
}
