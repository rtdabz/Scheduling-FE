import { usePeriodConfirmation } from "../../hooks/usePeriodConfirmation";
import { useActiveSemester } from "../../hooks/useActiveSemester";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import {
  ChevronLeft,
  ChevronRight,
  CopyPlus,
  Eye,
  FileJson,
  History,
  Printer,
  RefreshCw,
} from "lucide-react";
import api from "../../lib/api";
import { getCachedData, setCachedData } from "../../lib/dataCache";
import { WEEK_DAYS } from "../../components/scheduling/WeeklyTimetableGrid";
import { formatTime12h, timeToSlot } from "../../lib/timeGrid";
import { scheduleLocationLabel } from "../../lib/scheduleLocation";
import type { ColumnDef } from "@tanstack/react-table";
import DataTable from "../../components/ui/DataTable";
import { useDataTable } from "../../components/ui/useDataTable";
import type {
  ApiDepartmentRecord,
  DeliveryMode,
  ScheduleItem,
  ScheduleSignatories,
  UserSummary,
  Section,
  Semester,
} from "../ClassSchedules/SchedulerPanel/types";
import PrintSchedule from "../ClassSchedules/SchedulerPanel/PrintSchedule";
import type { SchedulePdfInput } from "../ClassSchedules/SchedulerPanel/schedulePdf";
import ScheduleApprovalPreviewModal from "../../components/scheduling/ScheduleApprovalPreviewModal";
import { fullSemesterLabel, semesterLabel } from "../../lib/semesterLabel";
import TableActionButton from "../../components/ui/TableActionButton";
import SchedulePlacementComparison, { type SchedulePlacementChange } from "../../components/scheduling/SchedulePlacementComparison";
import ScheduleReuseIssuesModal, { type ReuseIssue } from "../../components/scheduling/ScheduleReuseIssuesModal";
import { useToast } from "../../context/ToastContext";
import { downloadFile } from "../../lib/exportFile";
import { officeManagesNoProgram, PROGRAM_HEAD_MANAGED_MESSAGE } from "../../lib/storedUser";
import { useProgramAccess } from "../../hooks/useProgramAccess";
import { useLiveRevision } from "../../hooks/useLiveRefresh";
import { invalidateCacheGroups } from "../../lib/cacheGroups";
import { VPAA_APPROVED_STATUSES } from "../../lib/scheduleStatus";

type Snapshot = {
  id: number;
  schedule_id: number | null;
  section_id: number | null;
  section_name?: string;
  section_year_level?: number | null;
  section_semester?: string | null;
  course_code?: string;
  course_name?: string;
  course_category?: string | null;
  units?: number | null;
  lecture_hours?: number | null;
  lab_hours?: number | null;
  faculty_name?: string;
  room_name?: string;
  department_name?: string | null;
  department_code?: string | null;
  department_logo?: string | null;
  snapshot: (Record<string, unknown> & { signatories?: ScheduleSignatories | null }) | null;
};
type Entry = {
  id: number;
  action: string;
  reuse_source_version_ids?: number[];
  schedule_amendment_id?: number | null;
  original_submission_id?: number | null;
  original_approvals?: { section_id: number; original_submission_id: number }[];
  can_reuse?: boolean;
  group_id?: string | null;
  schedule_id: number | null;
  semester_id: number | null;
  academic_year?: string | null;
  semester?: string | null;
  section_id: number | null;
  course_id: number | null;
  department_id: number | null;
  schedule_label: string;
  schedule_count: number;
  section_count: number;
  rejection_reason?: string | null;
  modification_reason?: string | null;
  department?: ApiDepartmentRecord | null;
  /** Officials recorded when this decision was made. */
  signatories?: ScheduleSignatories | null;
  snapshot: Record<string, unknown> | null;
  actor: { name: string | null; username: string | null; role: string | null } | null;
  created_at: string | null;
};
/**
 * The list is a summary. Class snapshots are loaded from
 * GET /schedule-history/{id} only when an entry is viewed or printed.
 */
type EntryDetail = Entry & {
  snapshots: Snapshot[];
  placement_changes?: SchedulePlacementChange[];
  placement_version?: "before" | null;
  /** Current account data, used only when the entry has no recorded signatories; never historical evidence. */
  users?: UserSummary[];
};
type Response = {
  data: Entry[];
  meta: {
    current_page: number;
    per_page: number;
    total: number;
    last_page: number;
    from: number | null;
    to: number | null;
  };
};

const APPROVAL_LABEL = "Approved by VPAA";
const ARCHIVE_LABEL = "Semester snapshot";
const EMPTY_ENTRIES: Entry[] = [];
type HistoryType = "approved" | "archived";
const archived = (entry: Entry) => entry.action === "schedule_semester_archived";
const modified = (entry: Entry) => entry.action === "schedule_modified_by_vpaa";
const eventLabel = (entry: Entry) => modified(entry) ? "Modified by VPAA" : archived(entry) ? ARCHIVE_LABEL : APPROVAL_LABEL;
const apiMessage = (e: unknown, fallback: string): string =>
  axios.isAxiosError<{ message?: string }>(e) && typeof e.response?.data?.message === "string"
    ? e.response.data.message
    : fallback;
const filenameFrom = (header: unknown, fallback: string): string => {
  const match = typeof header === "string" ? /filename="?([^";]+)"?/i.exec(header) : null;
  return match?.[1] ?? fallback;
};
const dateFormat = new Intl.DateTimeFormat("en-PH", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Manila",
});
const date = (value: string | null) => {
  const timestamp = value ? Date.parse(value) : NaN;
  return Number.isNaN(timestamp) ? "Date unavailable" : dateFormat.format(timestamp);
};
const value = (s: Record<string, unknown>, key: string) => String(s[key] ?? "");
const number = (s: Record<string, unknown>, key: string) => Number(s[key] ?? 0);
const mode = (v: string): DeliveryMode =>
  v === "online" || v === "field" ? v : "on-site";
const bool = (v: unknown) => v === true || v === 1 || v === "1";
const noop = () => undefined;
type SavedMeeting = Snapshot & { snapshot: NonNullable<Snapshot["snapshot"]> };

const historyMeeting = (item: SavedMeeting): ScheduleItem => {
  const { snapshot } = item;
  const start = timeToSlot(value(snapshot, "start_time"));
  const end = Math.max(start + 1, timeToSlot(value(snapshot, "end_time")));
  const day = value(snapshot, "day");
  const courseId = String(
    number(snapshot, "course_id") || item.schedule_id || item.id,
  );
  const courseCode = item.course_code || "Course";
  const courseName = item.course_name || "Untitled course";
  const meetingMode = mode(value(snapshot, "mode"));
  const savedStatus = value(snapshot, "status");
  return {
    id: String(item.schedule_id ?? item.id),
    semesterId: number(snapshot, "semester_id"),
    departmentId: number(snapshot, "department_id"),
    courseId,
    courseCode,
    subjectCode: courseCode,
    courseName,
    subjectName: courseName,
    courseType: item.course_category === "minor" ? "minor" : "major",
    lectureUnits: Number(item.lecture_hours ?? 0),
    laboratoryUnits: Number(item.lab_hours ?? 0),
    totalUnits: Number(item.units ?? 0),
    sectionName: item.section_name || "Section",
    roomName: scheduleLocationLabel(meetingMode, item.room_name),
    day,
    startTime: formatTime12h(value(snapshot, "start_time")),
    endTime: formatTime12h(value(snapshot, "end_time")),
    mode: meetingMode,
    facultyName: item.faculty_name || null,
    facultyId: value(snapshot, "faculty_id") || null,
    status: VPAA_APPROVED_STATUSES.find((status) => status === savedStatus) ?? "approved",
    dayIndex: WEEK_DAYS.indexOf(day as (typeof WEEK_DAYS)[number]),
    startSlot: start,
    durationSlots: end - start,
    sectionId: String(item.section_id ?? number(snapshot, "section_id")),
    roomId: value(snapshot, "room_id"),
    isHybrid: bool(snapshot.is_hybrid),
    createdById: number(snapshot, "created_by") || null,
    signatories: snapshot.signatories ?? null,
  };
};

const pdfInputFor = (entry: EntryDetail): SchedulePdfInput => {
  const meetings = entry.snapshots.filter((item): item is SavedMeeting => item.snapshot != null);
  const departmentOf = (item: SavedMeeting) => Number(item.snapshot.department_id ?? entry.department_id ?? 0);
  const sections: Section[] = Array.from(
    new Map(meetings.map((item) => [String(item.section_id ?? number(item.snapshot, "section_id")), item])).entries(),
  )
    .map(([id, item]) => ({
      id,
      name: item.section_name || "Section",
      yearLevel: Math.min(4, Math.max(1, Number(item.section_year_level ?? 1))) as Section["yearLevel"],
      semester: (item.section_semester || entry.semester || "1st") as Section["semester"],
      departmentId: departmentOf(item),
      programId: item.snapshot.program_id == null ? undefined : Number(item.snapshot.program_id),
      semesterId: Number(item.snapshot.semester_id ?? entry.semester_id ?? 0),
      status: "active" as const,
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
  const departments: ApiDepartmentRecord[] = Array.from(
    new Map(meetings.map((item) => [departmentOf(item), {
      id: departmentOf(item),
      department_name: item.department_name || entry.department?.department_name || "Department",
      department_code: item.department_code || entry.department?.department_code || "",
      logo: item.department_logo || entry.department?.logo || null,
    }])).values(),
  );
  return {
    sections,
    allSchedules: meetings.map(historyMeeting),
    selectedSectionId: sections[0]?.id ?? "",
    departments,
    users: entry.users ?? [],
    signatories: entry.signatories ?? null,
    historicalDocument: true,
    historyVersionLabel: `Historical snapshot #${entry.id}${entry.placement_version === "before" ? " (before modification)" : ""}`,
    ...(entry.schedule_amendment_id ? { courseAddition: true } : {}),
    activeSemester: {
      id: entry.semester_id ?? 0,
      academic_year: entry.academic_year || "",
      semester: (entry.semester || "1st") as Semester["semester"],
      is_active: false,
    },
  };
};

export default function ScheduleHistory() {
  const access = useProgramAccess();
  const scope = `${access.user?.id}:${access.user?.role}:${access.user?.department_id}:${access.user?.program_id}`;
  return <ScheduleHistoryWorkspace key={scope} scope={scope} access={access} />;
}

function ScheduleHistoryWorkspace({ access, scope }: { access: ReturnType<typeof useProgramAccess>; scope: string }) {
  const { toast } = useToast();
  const confirm = usePeriodConfirmation();
  const { signal, revision: activePeriodRevision } = useActiveSemester();
  const isVpaa = access.user?.role === "vpaa";
  const canReuse = (access.user?.permissions ?? []).includes("schedule.create");
  const lookupRevision = useLiveRevision(['users', 'departments']);
  const historyRevision = useLiveRevision(['schedules', 'approvals', 'settings', 'academic-period'], true);
  const permissionKey = access.user?.can_edit_program_ids?.join(',');
  const [loadedRevision, setLoadedRevision] = useState('');
  const loadVersion = useRef(0);
  const discardLoad = useCallback(() => { loadVersion.current++; }, []);
  const [busy, setBusy] = useState<{ id: number; action: "reuse" | "export" | "view" | "print" } | null>(null);
  const details = useRef(new Map<string, EntryDetail>());
  const [reuseIssues, setReuseIssues] = useState<{ revision: number; issues: ReuseIssue[]; scheduleLabel: string; period: string; returnFocusTo: HTMLElement | null } | null>(null);
  const [selected, setSelected] = useState<EntryDetail | null>(null);
  const [printingEntry, setPrintingEntry] = useState<EntryDetail | null>(null);
  const [isPrintOpen, setIsPrintOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [type, setType] = useState<HistoryType>("approved");
  const [department, setDepartment] = useState<ApiDepartmentRecord>();
  const departmentId = isVpaa ? department?.id : undefined;
  const cacheKey = `page:schedule-overview:history:${scope}:${type}:${departmentId ?? "all"}:${page}`;
  const revision = `${cacheKey}:${historyRevision}:${lookupRevision}:${permissionKey}:${canReuse}`;
  const mayReuse = (entry: Entry) => access.ready && loadedRevision === revision
    && !officeManagesNoProgram(access.user) && entry.can_reuse === true;
  const [departments, setDepartments] = useState<ApiDepartmentRecord[]>([]);
  const [departmentLoadError, setDepartmentLoadError] = useState(false);
  const [departmentRefresh, setDepartmentRefresh] = useState(0);
  const departmentOptions = department && !departments.some(({ id }) => id === department.id)
    ? [...departments, department]
    : departments;
  const [result, setResult] = useState(() => ({ key: cacheKey, response: getCachedData<Response>(cacheKey) }));
  const [loading, setLoading] = useState(!result.response);
  const [error, setError] = useState("");
  const current = result.key === cacheKey ? result.response : undefined;
  const meta = current?.meta;
  const isLoading = loading || result.key !== cacheKey;

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    const cachedPage = getCachedData<Response>(cacheKey);
    if (cachedPage) setResult({ key: cacheKey, response: cachedPage });
    if (!cachedPage) setLoading(true);
    setLoadedRevision("");
    setError("");
    try {
      const response = await api.get<Response>("/schedule-history", {
        params: {
          page,
          per_page: 10,
          type,
          ...(departmentId === undefined ? {} : { department_id: departmentId }),
        },
      });
      if (version !== loadVersion.current) return;
      if (page > response.data.meta.last_page) {
        setPage(response.data.meta.last_page);
        return;
      }
      setResult({ key: cacheKey, response: response.data });
      setLoadedRevision(revision);
      setCachedData<Response>(cacheKey, response.data);
    } catch (e: unknown) {
      if (version !== loadVersion.current) return;
      setResult({ key: cacheKey, response: undefined });
      setError(
        axios.isAxiosError<{ message?: string }>(e)
          ? e.response?.data?.message || "Unable to load schedule history."
          : "Unable to load schedule history.",
      );
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, [page, departmentId, type, cacheKey, revision]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    return discardLoad;
  }, [discardLoad, load]);

  useEffect(() => {
    if (!isVpaa) return;
    let active = true;
    api.get<ApiDepartmentRecord[]>("/departments").then(({ data }) => {
      if (!active) return;
      setDepartments(data);
      setDepartmentLoadError(false);
    }).catch(() => {
      if (active) setDepartmentLoadError(true);
    });
    return () => { active = false; };
  }, [isVpaa, lookupRevision, departmentRefresh]);

  const detailFor = async (entry: Entry, action: "view" | "print", before = false): Promise<EntryDetail | null> => {
    const key = `${entry.id}:${before}`;
    const known = details.current.get(key);
    if (known) return known;
    setBusy({ id: entry.id, action });
    try {
      const path = `/schedule-history/${entry.id}`;
      const response = before
        ? await api.get<{ data: EntryDetail }>(path, { params: { placement_version: "before" } })
        : await api.get<{ data: EntryDetail }>(path);
      details.current.set(key, response.data.data);
      return response.data.data;
    } catch (e: unknown) {
      toast.error("Unable to open schedule", apiMessage(e, "Unable to load this schedule's classes."));
      return null;
    } finally {
      setBusy(null);
    }
  };
  const open = async (entry: Entry) => {
    if (busy !== null) return;
    const detail = await detailFor(entry, "view");
    if (!detail) return;
    setSelected(detail);
    setIsPrintOpen(false);
  };
  const switchPlacementVersion = async (entry: EntryDetail) => {
    const detail = await detailFor(entry, "view", entry.placement_version !== "before");
    if (detail) setSelected((current) => current?.id === entry.id ? detail : current);
  };
  const print = async (entry: Entry) => {
    if (busy !== null) return;
    const detail = await detailFor(entry, "print");
    if (!detail) return;
    setPrintingEntry(detail);
    setIsPrintOpen(true);
  };
  const exportJson = async (entry: Entry) => {
    if (busy !== null) return;
    setBusy({ id: entry.id, action: "export" });
    try {
      const response = await api.get<Blob>(`/schedule-history/${entry.id}/export`, { responseType: "blob" });
      downloadFile(response.data, filenameFrom(response.headers?.["content-disposition"], `schedule-history-${entry.id}.json`));
    } catch {
      toast.error("Export failed", "Unable to export this schedule as JSON.");
    } finally {
      setBusy(null);
    }
  };
  const reuse = async (entry: Entry) => {
    if (!canReuse || !mayReuse(entry) || busy !== null) return;
    const version = loadVersion.current;
    const returnFocusTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const period = [semesterLabel(entry.semester), entry.academic_year ? `A.Y. ${entry.academic_year}` : ""].filter(Boolean).join(", ");
    setBusy({ id: entry.id, action: "reuse" });
    try {
      const { data: destination } = await api.get<Semester | null>("/semesters/active", {
        validateStatus: (status) => status === 200 || status === 404,
      });
      if (signal?.aborted) return;
      if (version !== loadVersion.current) return;
      if (!destination?.id) {
        toast.error("Reuse unavailable", "Activate the destination semester before reusing a schedule.");
        return;
      }
      if (Number(destination.id) === entry.semester_id) {
        toast.info("This schedule belongs to the active semester", "Activate a different academic year for the same semester term to reuse this schedule.");
        return;
      }
      const confirmed = await confirm({
        title: "Create a draft from this schedule?",
        eyebrow: "Schedule Reuse",
        message: `Copy ${entry.schedule_label} (${period}) into ${fullSemesterLabel(destination)} as a new timetable draft. Schedule History retains the saved schedule. The draft must pass compatibility checks and go through approval before instructor assignment.`,
        confirmLabel: "Reuse schedule",
        variant: "info",
      });
      if (!confirmed || signal?.aborted || version !== loadVersion.current) return;
      const response = await api.post<{ message: string }>(`/schedule-history/${entry.id}/reuse`, {
        expected_active_semester_id: destination.id,
      });
      invalidateCacheGroups("schedules", "dashboards");
      toast.success("Schedule reused", response.data.message);
    } catch (e: unknown) {
      const issues = axios.isAxiosError<{ issues?: ReuseIssue[] }>(e) ? e.response?.data?.issues : undefined;
      if (issues?.length) {
        if (signal?.aborted) return;
        setReuseIssues({ revision: activePeriodRevision, issues, scheduleLabel: entry.schedule_label, period, returnFocusTo });
      } else {
        toast.error("Reuse failed", apiMessage(e, "Unable to reuse this schedule."));
      }
    } finally {
      setBusy(null);
    }
  };
  const viewInput = useMemo(() => (selected ? pdfInputFor(selected) : null), [selected]);
  const printInput = useMemo(() => (printingEntry ? pdfInputFor(printingEntry) : null), [printingEntry]);

  const historyColumns: ColumnDef<Entry>[] = [
    {
      id: "decision",
      header: "Event",
      cell: ({ row }) => (
        <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${archived(row.original) ? "bg-slate-100 text-slate-700" : "bg-emerald-50 text-emerald-700"}`}>
          {eventLabel(row.original)}
        </span>
      ),
    },
    {
      id: "schedule",
      header: "Schedule",
      meta: { cellClassName: "text-sm font-semibold text-gray-900" },
      cell: ({ row }) => (
        <>
          {row.original.schedule_label}
          {!!row.original.reuse_source_version_ids?.length && <p className="mt-0.5 text-xs font-normal text-gray-600">Includes reused classes</p>}
        </>
      ),
    },
    {
      id: "semester",
      header: "Semester",
      meta: { cellClassName: "text-sm font-semibold text-gray-900" },
      cell: ({ row }) => (
        <>
          {semesterLabel(row.original.semester)}
          {row.original.academic_year && <p className="text-xs font-normal text-gray-600 md:hidden">{row.original.academic_year}</p>}
        </>
      ),
    },
    { id: "academic_year", header: "A.Y.", meta: { hideBelow: "md", cellClassName: "text-sm font-semibold text-gray-900" }, cell: ({ row }) => row.original.academic_year || "—" },
    { id: "created_at", header: "Date and time", meta: { cellClassName: "whitespace-nowrap font-medium text-gray-600" }, cell: ({ row }) => date(row.original.created_at) },
    {
      id: "actor",
      meta: { hideBelow: "lg" },
      header: "Actor",
      cell: ({ row }) => (
        <>
          <p className="text-sm font-medium text-gray-800">{row.original.actor?.name || "Actor unavailable"}</p>
          <p className="font-medium uppercase text-gray-500">{row.original.actor?.role || "unknown"}</p>
        </>
      ),
    },
    {
      id: "action",
      header: "Action",
      meta: { stopRowClick: true },
      cell: ({ row }) => (
        <div className="flex items-center gap-2">
          <TableActionButton
            label="View schedule"
            variant="view"
            disabled={busy !== null}
            aria-busy={busy?.id === row.original.id && busy.action === "view"}
            onClick={() => void open(row.original)}
          >
            <Eye className="h-4 w-4" />
          </TableActionButton>
          <TableActionButton
            label="Print schedule"
            variant="print"
            disabled={busy !== null}
            aria-busy={busy?.id === row.original.id && busy.action === "print"}
            onClick={() => void print(row.original)}
          >
            <Printer className="h-4 w-4" />
          </TableActionButton>
          {canReuse && (
            <TableActionButton
              id={`schedule-history-reuse-${row.original.id}`}
              label="Reuse schedule"
              variant="success"
              disabled={busy !== null || !mayReuse(row.original)}
              title={!mayReuse(row.original) ? row.original.can_reuse === false || officeManagesNoProgram(access.user) ? PROGRAM_HEAD_MANAGED_MESSAGE : 'Checking program permissions…' : 'Reuse schedule'}
              aria-busy={busy?.id === row.original.id && busy.action === "reuse"}
              onClick={() => void reuse(row.original)}
            >
              <CopyPlus className="h-4 w-4" />
            </TableActionButton>
          )}
          <TableActionButton
            label="Export JSON"
            variant="neutral"
            disabled={busy !== null}
            aria-busy={busy?.id === row.original.id && busy.action === "export"}
            onClick={() => void exportJson(row.original)}
          >
            <FileJson className="h-4 w-4" />
          </TableActionButton>
        </div>
      ),
    },
  ];
  const historyTable = useDataTable({
    data: current?.data ?? EMPTY_ENTRIES,
    columns: historyColumns,
    pageSize: false,
    enableSorting: false,
    getRowId: (entry) => String(entry.id),
  });

  return (
    <div id="schedule-history-page" className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap gap-3">
          <select
            aria-label="History type"
            value={type}
            onChange={(event) => {
              setType(event.target.value as HistoryType);
              setPage(1);
            }}
            className="max-w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-sm text-gray-800 focus:outline-none focus:ring-1 focus:ring-[#5A1220]"
          >
          <option value="approved">VPAA approvals and modifications</option>
            <option value="archived">Semester snapshots</option>
          </select>
          {isVpaa && (
            <select
              aria-label="Department"
              value={departmentId ?? ""}
              onChange={(event) => {
                setDepartment(departmentOptions.find(({ id }) => String(id) === event.target.value));
                setPage(1);
              }}
              disabled={departmentOptions.length === 0}
              className="w-full min-w-0 max-w-[240px] rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-sm text-gray-800 focus:outline-none focus:ring-1 focus:ring-[#5A1220] disabled:opacity-60"
            >
              <option value="">{departmentLoadError && departmentOptions.length === 0 ? "Departments unavailable" : "All departments"}</option>
              {departmentOptions.map(({ id, department_code, department_name }) => (
                <option key={id} value={id}>{department_code} — {department_name}</option>
              ))}
            </select>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            if (isVpaa) setDepartmentRefresh((value) => value + 1);
            setLoading(true);
            void load();
          }}
          disabled={isLoading}
          className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        {error ? (
          <div
            role="alert"
            className="p-10 text-center text-sm font-semibold text-red-700"
          >
            {error}
          </div>
        ) : (
          <DataTable
            table={historyTable}
            variant="embedded"
            isLoading={isLoading}
            ariaLabel="Schedule history"
            onRowClick={(entry) => void open(entry)}
            emptyState={
              <>
                <History className="mx-auto h-10 w-10 text-gray-300" />
                <p className="mt-3 font-semibold text-gray-700">
                  {type === "archived" ? "No semester snapshots match these filters" : departmentId === undefined ? "No VPAA-approved schedules yet" : "No approved schedules match these filters"}
                </p>
              </>
            }
          />
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 px-4 py-3 text-sm text-gray-600">
          <span>
            {meta && meta.from !== null
              ? `${meta.from}-${meta.to} of ${meta.total}`
              : meta ? "0 entries" : ""}
          </span>
          <div className="flex items-center gap-2">
            <button
              aria-label="Previous page"
              disabled={page <= 1 || isLoading}
              onClick={() => setPage((v) => v - 1)}
              className="rounded-md border border-gray-300 p-1.5 disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span>
              {meta ? `Page ${meta.current_page} of ${meta.last_page}` : `Page ${page}`}
            </span>
            <button
              aria-label="Next page"
              disabled={!meta || page >= meta.last_page || isLoading}
              onClick={() => setPage((v) => v + 1)}
              className="rounded-md border border-gray-300 p-1.5 disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
      {selected && (
        <ScheduleApprovalPreviewModal
          open
          title={selected.schedule_label}
          status="approved"
          statusLabel={selected.placement_version === "before" ? "Before modification" : eventLabel(selected)}
          printInput={viewInput}
          canAct={false}
          headerActions={modified(selected) && (
            <button type="button" disabled={busy !== null} onClick={() => void switchPlacementVersion(selected)} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 disabled:opacity-50">
              {selected.placement_version === "before" ? "View after modification" : "View before modification"}
            </button>
          )}
          checks={
            <div className="px-5 py-3 text-sm text-gray-600">
              <p className="mb-1 font-semibold">Historical snapshot #{selected.id}</p>
              {date(selected.created_at)}
              {` · by ${selected.actor?.name || "Actor unavailable"}`}
              {" · "}
              {selected.section_count} section{selected.section_count === 1 ? "" : "s"}
              {selected.original_approvals?.length ? (
                <p className="mt-1">Original VPAA approvals {[...new Set(selected.original_approvals.map((item) => `#${item.original_submission_id}`))].join(', ')}</p>
              ) : selected.original_submission_id && <p className="mt-1">Original VPAA approval #{selected.original_submission_id}</p>}
              {!!selected.reuse_source_version_ids?.length && (
                <p className="mt-1">Includes classes reused from {selected.reuse_source_version_ids.length === 1 ? "history entry" : "history entries"} {selected.reuse_source_version_ids.map((id) => `#${id}`).join(", ")}.</p>
              )}
              {selected.rejection_reason && (
                <p className="mt-2 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-red-800">
                  <span className="font-semibold">Reason:</span> {selected.rejection_reason}
                </p>
              )}
              {selected.modification_reason && <p className="my-2"><span className="font-semibold">Modification reason</span> {selected.modification_reason}</p>}
              {Boolean(selected.placement_changes?.length) && <SchedulePlacementComparison changes={selected.placement_changes ?? []} />}
            </div>
          }
          onApprove={noop}
          onReject={noop}
          onClose={() => setSelected(null)}
        />
      )}
      {reuseIssues?.revision === activePeriodRevision && <ScheduleReuseIssuesModal {...reuseIssues} onClose={() => setReuseIssues(null)} />}
      {printInput && (
        <PrintSchedule
          {...printInput}
          isPrintModalOpen={isPrintOpen}
          setIsPrintModalOpen={setIsPrintOpen}
        />
      )}
    </div>
  );
}
