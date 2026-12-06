import { usePeriodConfirmation } from "../../../../hooks/usePeriodConfirmation";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Ban, BookOpen, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Clock, Info, Layers3, ListChecks, PanelLeftClose, PanelLeftOpen, Pencil, Plus, Save, Search, Scale, SlidersHorizontal, UserCheck, UserRound, Users, X } from 'lucide-react';
import type { ColumnDef } from "@tanstack/react-table";
import DataTable from "../../../../components/ui/DataTable";
import { useDataTable } from "../../../../components/ui/useDataTable";
import { INSTRUCTOR_ASSIGNABLE_STATUSES, type Faculty, type ScheduleItem, type Subject } from "../types";
import ProfileAvatar from "../../../../components/ui/ProfileAvatar";
import TableActionButton from "../../../../components/ui/TableActionButton";
import { useToast } from "../../../../context/ToastContext";
import { facultyEligibilityForSubject, subjectForSchedule } from "../facultyEligibility";
import { instructorMeetingGroupKey } from "../instructorAssignmentScope";
import { AVAILABILITY_WARNING_TITLE, isAvailabilityWarning } from "../../../../lib/availabilityWindows";
import { LOAD_TIER_LABELS, basicLoadOf, isFacultyLoadBlocked, loadTierForUnits, proBonoStatusOf, type LoadAllowances, type LoadTier, type ProBonoStatus } from "../../../../lib/facultyLoad";
import { employmentLabel } from "../employmentLabel";
import LoadingSpinner from "../../../../components/ui/LoadingSpinner";
import { useWorkflowDialog } from "../GenerateSchedule/useWorkflowDialog";
import { useInstructorAssignmentDraft, type DraftScope, type InstructorAssignmentDraftPayload } from "../hooks/useInstructorAssignmentDraft";
import AutoSaveIndicator from "../AutoSaveIndicator";
import WizardProgressStepper from "../GenerateSchedule/WizardProgressStepper";
import './AutoAssignModal.css';

/* eslint-disable react-hooks/set-state-in-effect */

interface AssignmentBatch {
  scheduleIds: string[];
  facultyId: string;
}

interface AutoAssignModalProps {
  isOpen: boolean;
  onClose: () => void;
  schedules: ScheduleItem[];
  subjects: Subject[];
  faculties: Faculty[];
  departmentId: number | null;
  programId?: number | null;
  facultyActionSlotId: string | null;
  canManageScheduleFaculty: (schedule: ScheduleItem) => boolean;
  /** True for a major class only its Program Head may staff. */
  isProgramHeadOnlyMajorSchedule?: (schedule: ScheduleItem) => boolean;
  checkFacultyConflict: (facultyId: string, scheduleId: string) => string | null;
  onAssign: (assignments: AssignmentBatch[]) => Promise<boolean>;
  onRemoveAssignment?: (scheduleIds: string[]) => Promise<boolean>;
  /** When set, the list is auto-saved to the server for this department and semester and restored on reopen. */
  draftScope?: DraftScope | null;
  prepareDraft?: boolean;
}

interface SectionGroup {
  key: string;
  courseId: string;
  yearLevel: number;
  sectionId: string;
  sectionName: string;
  courseCode: string;
  courseName: string;
  units: number;
  schedules: ScheduleItem[];
  assignedFacultyId: string | null;
}

interface QueuedAssignment {
  key: string;
  classKey: string;
  facultyId: string;
  facultyName: string;
  courseCode: string;
  courseName: string;
  sectionName: string;
  units: number;
  schedule: string;
  mode: string;
  scheduleIds: string[];
  conflict?: string | null;
  proBono?: boolean;
  loadStatus?: ProBonoStatus;
  addedUnits?: number;
}

const steps = [
  { id: 1, title: "Build list" },
  { id: 2, title: "Review" },
  { id: 3, title: "Confirm & save" },
];

const overlaps = (left: ScheduleItem, right: ScheduleItem): boolean =>
  left.dayIndex === right.dayIndex
  && left.startSlot < right.startSlot + right.durationSlots
  && right.startSlot < left.startSlot + left.durationSlots;

const QUEUED_ISSUE = "Queued for assignment";

const loadBandsOf = (faculty?: Faculty): LoadAllowances => ({
  basicLoad: faculty?.requiredUnits ?? basicLoadOf(faculty?.maxUnits, faculty?.deloadUnits),
  overloadUnits: faculty?.overloadUnits ?? 0,
});

// Display-only tones for this modal. Overload is an allowed allowance, so it reads amber;
// red is kept for loads past the ceiling. (The shared LOAD_TIER_BADGE_CLASSES paints
// overload red and is used elsewhere, so it is not changed here.)
const LOAD_TONE: Record<LoadTier, { badge: string; bar: string; text: string }> = {
  basic: { badge: "border-emerald-200 bg-emerald-50 text-emerald-700", bar: "bg-emerald-500", text: "text-emerald-700" },
  overload: { badge: "border-[#F5A623]/45 bg-[#F5A623]/10 text-[#8A5A12]", bar: "bg-[#F5A623]", text: "text-[#8A5A12]" },
  pro_bono: { badge: "border-[#F5A623]/45 bg-[#F5A623]/10 text-[#8A5A12]", bar: "bg-[#F5A623]", text: "text-[#8A5A12]" },
  beyond_ceiling: { badge: "border-rose-200 bg-rose-50 text-rose-700", bar: "bg-rose-500", text: "text-rose-700" },
};

interface LoadDisplay {
  bands: LoadAllowances;
  ceiling: number;
  tier: LoadTier | null;
  label: string;
  badgeClass: string;
  percentage: number;
  barClass: string;
  textClass: string;
}

const loadDisplay = (faculty: Faculty | undefined, units: number): LoadDisplay => {
  const bands = loadBandsOf(faculty);
  const ceiling = faculty?.unitCeiling ?? bands.basicLoad + Math.max(0, bands.overloadUnits);

  if (ceiling <= 0) {
    return {
      bands,
      ceiling,
      tier: null,
      label: "No load recorded",
      badgeClass: "border-[#E2D9D0] bg-[#F7F4F0] text-[#625a54]",
      percentage: 0,
      barClass: "bg-[#D7CCC1]",
      textClass: "text-[#625a54]",
    };
  }

  const tier = loadTierForUnits(bands, units);

  return {
    bands,
    ceiling,
    tier,
    label: tier === "basic" ? "Total Load" : LOAD_TIER_LABELS[tier],
    badgeClass: LOAD_TONE[tier].badge,
    percentage: Math.min(100, (units / ceiling) * 100),
    barClass: LOAD_TONE[tier].bar,
    textClass: LOAD_TONE[tier].text,
  };
};

const staffingUnits = (faculty?: Faculty): number => faculty?.staffingAssignedUnits ?? faculty?.assignedUnits ?? 0;

const loadClassKey = (facultyId: string, sectionId: string, courseId: string): string =>
  `${facultyId}:${sectionId}:${courseId}`;

const assignmentLoadStatus = (faculty: Faculty | undefined, current: number, incoming: number): ProBonoStatus =>
  faculty ? proBonoStatusOf(current, loadDisplay(faculty, current).ceiling, incoming, faculty.hasConfirmedProBono) : "within";

const isPastBasicLoad = (faculty: Faculty | undefined, units: number): boolean => {
  const { tier } = loadDisplay(faculty, units);

  return tier !== null && tier !== "basic";
};

const MODE_ORDER: Record<string, number> = { "on-site": 0, field: 1, online: 2 };
const MODE_LABELS: Record<string, string> = { "on-site": "On-site", field: "Field", online: "Online" };

const scheduleEntries = (group: SectionGroup): { label: string; roomLabel: string; scheduleIds: string[] }[] => {
  const entries = new Map<string, ScheduleItem[]>();
  group.schedules
    .slice()
    .sort((left, right) => left.dayIndex - right.dayIndex || left.startSlot - right.startSlot)
    .forEach((schedule) => {
      const key = `${schedule.startTime}|${schedule.endTime}|${schedule.mode ?? ""}`;
      entries.set(key, [...(entries.get(key) ?? []), schedule]);
    });
  return [...entries.values()]
    .sort((left, right) => (MODE_ORDER[left[0].mode ?? ""] ?? 3) - (MODE_ORDER[right[0].mode ?? ""] ?? 3))
    .map((meetings) => {
      const days = meetings.length === 1 ? meetings[0].day : meetings.map((meeting) => meeting.day.slice(0, 3)).join("/");
      return {
        label: `${days} ${meetings[0].startTime}-${meetings[0].endTime}`,
        roomLabel: [...new Set(meetings.map((meeting) => meeting.roomName?.trim() || "Room not set"))].join(" / "),
        scheduleIds: meetings.map((meeting) => meeting.id),
      };
    });
};

const scheduleLabel = (group: SectionGroup): string => scheduleEntries(group).map((entry) => entry.label).join(" | ");

const meetingLabel = (schedule: ScheduleItem): string => `${schedule.day} ${schedule.startTime}-${schedule.endTime}`;

interface ConflictDetail {
  message: string;
  scheduleIds: Set<string>;
  counterpartIds: string[];
}

const modesLabel = (group: SectionGroup): string => [...new Set(group.schedules.map((schedule) => schedule.mode ?? "on-site"))]
  .sort((left, right) => (MODE_ORDER[left] ?? 3) - (MODE_ORDER[right] ?? 3))
  .map((mode) => MODE_LABELS[mode] ?? mode)
  .join(" | ");

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

const STEP_HELP: Record<number, string> = {
  1: "Add sections to the list, then review.",
  2: "Check loads and remove assignments as needed.",
  3: "Save to apply these assignments.",
};

export default function AutoAssignModal({
  isOpen,
  onClose,
  schedules,
  subjects,
  faculties: providedFaculties,
  departmentId,
  programId = null,
  facultyActionSlotId,
  canManageScheduleFaculty,
  isProgramHeadOnlyMajorSchedule,
  checkFacultyConflict,
  onAssign,
  onRemoveAssignment,
  draftScope = null,
  prepareDraft = false,
}: AutoAssignModalProps) {
  const { toast } = useToast();
  const confirm = usePeriodConfirmation();
  const faculties = useMemo(
    () => providedFaculties.filter((faculty) => (
      programId === null || Number(faculty.programId ?? 0) === Number(programId)
    )),
    [programId, providedFaculties],
  );
  const [step, setStep] = useState(1);
  const [facultyId, setFacultyId] = useState("");
  const [yearLevel, setYearLevel] = useState("1");
  const [courseId, setCourseId] = useState("");
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [storedAssignments, setAssignments] = useState<QueuedAssignment[]>([]);
  const assignments = useMemo(() => {
    const visible = new Set(schedules.filter((schedule) => schedule.instructorAssignmentVisible !== false).map((schedule) => schedule.id));
    return storedAssignments.filter((assignment) => assignment.scheduleIds.every((id) => visible.has(id)));
  }, [schedules, storedAssignments]);
  // Narrow screens only (see AutoAssignModal.css): folds the instructor list into a rail so the sections table gets the width.
  const [instructorsCollapsed, setInstructorsCollapsed] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const draftStore = useInstructorAssignmentDraft(draftScope, isOpen, prepareDraft);
  const draftPending = Boolean(draftScope && prepareDraft && !draftStore.loaded);
  // Auto-save starts only once the saved progress has been restored into the form.
  const [draftReady, setDraftReady] = useState(false);
  const handleClose = () => {
    draftStore.flush();
    onClose();
  };
  useWorkflowDialog(dialogRef, isOpen, handleClose, facultyActionSlotId === "bulk");

  const subjectsById = useMemo(() => new Map(subjects.map((subject) => [subject.id, subject])), [subjects]);
  const groups = useMemo<SectionGroup[]>(() => {
    const map = new Map<string, SectionGroup>();
    schedules.forEach((schedule) => {
      const key = instructorMeetingGroupKey(schedule);
      const existing = map.get(key);
      if (existing) {
        existing.schedules.push(schedule);
        return;
      }
      map.set(key, {
        key,
        courseId: schedule.courseId,
        yearLevel: Number(subjectsById.get(schedule.courseId)?.yearLevel ?? 1),
        sectionId: schedule.sectionId,
        sectionName: schedule.sectionName,
        courseCode: schedule.courseCode,
        courseName: schedule.courseName,
        units: schedule.totalUnits,
        schedules: [schedule],
        assignedFacultyId: null,
      });
    });
    return [...map.values()]
      .filter((group) => group.schedules.every((schedule) => schedule.instructorAssignmentVisible !== false
        && INSTRUCTOR_ASSIGNABLE_STATUSES.includes(schedule.status)))
      .map((group) => ({
        ...group,
        assignedFacultyId: group.schedules.every((schedule) => Boolean(schedule.facultyId))
          ? group.schedules[0]?.facultyId ?? null
          : null,
      }))
      .sort((left, right) => left.courseCode.localeCompare(right.courseCode) || left.sectionName.localeCompare(right.sectionName));
  }, [schedules, subjectsById]);

  const courseOptions = useMemo(() => {
    const ids = new Set(groups.filter((group) => group.yearLevel === Number(yearLevel)).map((group) => group.courseId));
    return subjects.filter((subject) => ids.has(subject.id)).sort((left, right) => left.code.localeCompare(right.code));
  }, [groups, subjects, yearLevel]);

  const courseProgramLabels = useMemo(() => {
    const programs = new Map<string, Set<string>>();
    groups
      .filter((group) => group.yearLevel === Number(yearLevel))
      .forEach((group) => {
        const code = group.schedules[0]?.programCode;
        if (!code) return;
        programs.set(group.courseId, (programs.get(group.courseId) ?? new Set()).add(code));
      });
    return new Map(courseOptions.map((course) => {
      const codes = course.programCode ? [course.programCode] : [...(programs.get(course.id) ?? [])].sort();
      return [course.id, codes.join(", ")];
    }));
  }, [courseOptions, groups, yearLevel]);

  const heldClasses = useMemo(() => new Set(schedules.flatMap((schedule) => schedule.facultyId
    ? [loadClassKey(schedule.facultyId, schedule.sectionId, schedule.courseId)]
    : [])), [schedules]);
  const { facultyLoads, queuedClasses, queuedLoads } = useMemo(() => {
    const loads = new Map<string, number>();
    const classes = new Set(heldClasses);
    faculties.forEach((faculty) => {
      loads.set(faculty.id, staffingUnits(faculty));
    });
    const queuedLoads = assignments.map((assignment) => {
      const current = loads.get(assignment.facultyId) ?? 0;
      const alreadyCounted = classes.has(assignment.classKey);
      const addedUnits = alreadyCounted ? 0 : assignment.units;
      classes.add(assignment.classKey);
      loads.set(assignment.facultyId, current + addedUnits);
      return { current, addedUnits, alreadyCounted };
    });
    return { facultyLoads: loads, queuedClasses: classes, queuedLoads };
  }, [assignments, faculties, heldClasses]);

  const checkedAssignments = useMemo(() => {
    if (!isOpen || draftPending || assignments.length === 0) return [];
    const scheduleById = new Map(schedules.map((schedule) => [schedule.id, schedule]));
    const facultyById = new Map(faculties.map((faculty) => [faculty.id, faculty]));
    const schedulesOf = (assignment: QueuedAssignment) => assignment.scheduleIds
      .map((scheduleId) => scheduleById.get(scheduleId))
      .filter((schedule): schedule is ScheduleItem => !!schedule);
    return assignments.map((assignment, index) => {
      const faculty = facultyById.get(assignment.facultyId);
      const { current, addedUnits, alreadyCounted } = queuedLoads[index];
      const loadStatus = alreadyCounted ? "within" : assignmentLoadStatus(faculty, current, addedUnits);
      const projected = current + addedUnits;
      const proBono = loadStatus === "confirm_pro_bono"
        || (loadStatus === "pro_bono" && projected === facultyLoads.get(assignment.facultyId));
      const own = schedulesOf(assignment);
      let conflict: string | null = null;
      for (const scheduleId of assignment.scheduleIds) {
        conflict = checkFacultyConflict(assignment.facultyId, scheduleId);
        if (conflict) break;
      }
      if (!conflict) {
        const clash = assignments.find((other) => other.key !== assignment.key
          && other.facultyId === assignment.facultyId
          && schedulesOf(other).some((schedule) => own.some((mine) => overlaps(mine, schedule))));
        if (clash) conflict = `Overlaps ${clash.courseCode} ${clash.sectionName} on the list`;
      }
      return { ...assignment, conflict, proBono, loadStatus, addedUnits };
    });
  }, [assignments, checkFacultyConflict, draftPending, faculties, facultyLoads, isOpen, queuedLoads, schedules]);

  /**
   * Rebuilds the saved list, keeping only unfinished work: classes that still exist, still have
   * unassigned meetings this user may staff, and are not listed twice. Classes assigned since
   * the draft was saved are dropped rather than overwritten.
   */
  function restoreAssignments(saved: InstructorAssignmentDraftPayload): QueuedAssignment[] {
    const restored: QueuedAssignment[] = [];
    const seenKeys = new Set<string>();
    const groupsBySchedule = new Map(groups.flatMap((group) => group.schedules.map((schedule) => [schedule.id, group] as const)));
    for (const item of saved.assignments ?? []) {
      const faculty = faculties.find((candidate) => candidate.id === item.faculty_id);
      if (!faculty) continue;
      const savedIds = new Set(item.schedule_ids.map(String));
      // Drafts created before meeting groups were split still carry the saved meeting IDs.
      const matchingGroups = new Set([...savedIds].map((id) => groupsBySchedule.get(id)));
      for (const group of matchingGroups) {
        if (!group || seenKeys.has(group.key) || group.assignedFacultyId) continue;
        const scheduleIds = group.schedules.filter((schedule) => savedIds.has(schedule.id)
          && !schedule.facultyId && canManageScheduleFaculty(schedule)).map((schedule) => schedule.id);
        if (scheduleIds.length === 0) continue;
        seenKeys.add(group.key);
        restored.push({
          key: group.key,
          classKey: loadClassKey(faculty.id, group.sectionId, group.courseId),
          facultyId: faculty.id,
          facultyName: faculty.name,
          courseCode: group.courseCode,
          courseName: group.courseName,
          sectionName: group.sectionName,
          units: group.units,
          schedule: scheduleLabel(group),
          mode: modesLabel(group),
          scheduleIds,
          conflict: null,
        });
      }
    }
    return restored;
  }

  const initializedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isOpen) {
      initializedForRef.current = null;
      setDraftReady(false);
      return;
    }
    // With auto-save, wait for the saved progress before filling the form.
    if (draftScope && !draftStore.loaded) return;
    const initKey = String(departmentId);
    if (initializedForRef.current === initKey) return;
    if (groups.length > 0) initializedForRef.current = initKey;
    const defaultFacultyId = faculties.find((faculty) => departmentId !== null && Number(faculty.departmentId) === Number(departmentId))?.id ?? faculties[0]?.id ?? "";
    const firstCourseFor = (level: number) => {
      const ids = new Set(groups.filter((group) => group.yearLevel === level).map((group) => group.courseId));
      return subjects.filter((subject) => ids.has(subject.id)).sort((left, right) => left.code.localeCompare(right.code))[0]?.id ?? "";
    };
    const initialYearLevel = [1, 2, 3, 4].find((level) => groups.some((group) => group.yearLevel === level)) ?? 1;

    const saved = draftScope ? draftStore.draft : null;
    const restored = saved ? restoreAssignments(saved) : [];
    const savedYear = Number(saved?.year_level);
    const yearLevelToUse = saved && groups.some((group) => group.yearLevel === savedYear) ? savedYear : initialYearLevel;
    const savedCourseValid = Boolean(saved?.course_id)
      && groups.some((group) => group.yearLevel === yearLevelToUse && group.courseId === saved?.course_id);

    setStep(restored.length > 0 ? Math.min(3, Math.max(1, Number(saved?.step) || 1)) : 1);
    setAssignments(restored);
    setFacultyId(saved?.faculty_id && faculties.some((faculty) => faculty.id === saved.faculty_id) ? saved.faculty_id : defaultFacultyId);
    setYearLevel(String(yearLevelToUse));
    setCourseId(savedCourseValid ? saved!.course_id! : firstCourseFor(yearLevelToUse));
    setSelectedKeys([]);
    if (groups.length > 0) setDraftReady(true);
    // restoreAssignments reads the same groups, faculties and permissions listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [departmentId, isOpen, faculties, groups, subjects, draftScope, draftStore.loaded, draftStore.draft]);



  // Auto-save every change once the form holds the restored progress.
  useEffect(() => {
    if (!isOpen || !draftScope || !draftReady) return;
    draftStore.save({
      step,
      faculty_id: facultyId || null,
      year_level: yearLevel || null,
      course_id: courseId || null,
      assignments: assignments.map((assignment) => ({
        key: assignment.scheduleIds[0],
        faculty_id: assignment.facultyId,
        schedule_ids: assignment.scheduleIds.map(Number),
      })),
    });
    // draftStore.save is stable for a given load; the saved fields are listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, draftScope, draftReady, step, facultyId, yearLevel, courseId, assignments, draftStore.save]);

  const selectedFaculty = faculties.find((faculty) => faculty.id === facultyId);
  const currentLoad = facultyLoads.get(facultyId) ?? 0;
  const courseGroups = useMemo(() => isOpen && !draftPending
    ? groups.filter((group) => group.yearLevel === Number(yearLevel) && group.courseId === courseId)
    : [], [courseId, draftPending, groups, isOpen, yearLevel]);

  const queuedKeys = new Set(assignments.map((assignment) => assignment.key));
  const getIssue = (group: SectionGroup): string | null => {
    if (group.assignedFacultyId) {
      const assignedFaculty = faculties.find((faculty) => faculty.id === group.assignedFacultyId);
      const assignedName = assignedFaculty?.name ?? group.schedules.find((schedule) => schedule.facultyId === group.assignedFacultyId)?.facultyName ?? "Instructor";
      const assignedDepartment = assignedFaculty?.departmentName ?? assignedFaculty?.departmentCode ?? "assigned department";
      return `Assigned Instructor: ${assignedName} from ${assignedDepartment}`;
    }
    if (queuedKeys.has(group.key)) {
      const queued = assignments.find((assignment) => assignment.key === group.key);
      const queuedName = faculties.find((faculty) => faculty.id === queued?.facultyId)?.name;
      return queuedName ? `Queued to ${queuedName}` : QUEUED_ISSUE;
    }
    const pendingSchedules = group.schedules.filter((schedule) => !schedule.facultyId);
    if (!pendingSchedules.every(canManageScheduleFaculty)) {
      return pendingSchedules.some((schedule) => isProgramHeadOnlyMajorSchedule?.(schedule))
        ? "Assigned teaching program only"
        : "Assigned teaching department only";
    }

    if (selectedFaculty) {
      const subject = subjectForSchedule(
        subjectsById.get(group.courseId),
        group.schedules[0],
      );
      const eligibility = facultyEligibilityForSubject(
        selectedFaculty,
        subject,
        group.schedules[0]?.departmentId ?? departmentId,
      );
      if (!eligibility.eligible) return eligibility.reason;
    }
    return null;
  };

  const getConflictDetail = (group: SectionGroup, selectionKeys = selectedKeys): ConflictDetail | null => {
    if (group.assignedFacultyId || queuedKeys.has(group.key) || !facultyId) return null;
    const pendingSchedules = group.schedules.filter((schedule) => !schedule.facultyId);
    const instructorClashes = pendingSchedules
      .map((schedule) => ({ schedule, message: checkFacultyConflict(facultyId, schedule.id) }))
      .filter((clash): clash is { schedule: ScheduleItem; message: string } => !!clash.message);
    if (instructorClashes.length > 0) {
      return { message: instructorClashes[0].message, scheduleIds: new Set(instructorClashes.map((clash) => clash.schedule.id)), counterpartIds: [] };
    }
    const others: { label: string; schedules: ScheduleItem[] }[] = [
      ...assignments
        .filter((assignment) => assignment.facultyId === facultyId)
        .map((assignment) => ({
          label: `${assignment.courseCode} ${assignment.sectionName} on the list`,
          schedules: assignment.scheduleIds
            .map((scheduleId) => schedules.find((schedule) => schedule.id === scheduleId))
            .filter((schedule): schedule is ScheduleItem => !!schedule),
        })),
      ...groups
        .filter((selectedGroup) => selectedGroup.key !== group.key && selectionKeys.includes(selectedGroup.key))
        .map((selectedGroup) => ({ label: selectedGroup.sectionName, schedules: selectedGroup.schedules })),
    ];
    for (const other of others) {
      const clashing = pendingSchedules.filter((schedule) => other.schedules.some((theirs) => overlaps(schedule, theirs)));
      if (clashing.length > 0) {
        return {
          message: `Overlaps ${other.label} · ${clashing.map(meetingLabel).join(", ")}`,
          scheduleIds: new Set(clashing.map((schedule) => schedule.id)),
          counterpartIds: other.schedules
            .filter((theirs) => clashing.some((schedule) => overlaps(schedule, theirs)))
            .map((theirs) => theirs.id),
        };
      }
    }
    return null;
  };
  const getConflict = (group: SectionGroup, selectionKeys = selectedKeys): string | null =>
    getConflictDetail(group, selectionKeys)?.message ?? null;
  const getConflictMeetings = (group: SectionGroup): Set<string> =>
    getConflictDetail(group)?.scheduleIds ?? new Set();

  const clashPartners = new Map<string, string[]>();
  courseGroups.forEach((group) => {
    if (getIssue(group)) return;
    getConflictDetail(group)?.counterpartIds.forEach((id) => {
      clashPartners.set(id, [...(clashPartners.get(id) ?? []), group.sectionName]);
    });
  });

  const courseGroupByKey = new Map(courseGroups.map((group) => [group.key, group]));
  const selectedGroups = selectedKeys.flatMap((key) => courseGroupByKey.get(key) ?? []);
  const classFor = (group: SectionGroup) => loadClassKey(facultyId, group.sectionId, group.courseId);
  const selectedClasses = new Set(queuedClasses);
  let selectedUnits = 0;
  for (const group of selectedGroups) {
    const key = classFor(group);
    if (!selectedClasses.has(key)) selectedUnits += group.units;
    selectedClasses.add(key);
  }
  const projectedLoad = loadDisplay(selectedFaculty, currentLoad + selectedUnits);
  const isSaving = facultyActionSlotId === "bulk";

  const selectFaculty = (id: string) => {
    setFacultyId(id);
    setSelectedKeys([]);
  };

  const selectCourse = (id: string) => {
    setCourseId(id);
    setSelectedKeys([]);
  };

  const selectYearLevel = (value: string) => {
    const matchingCourseIds = new Set(groups.filter((group) => group.yearLevel === Number(value)).map((group) => group.courseId));
    const firstCourse = subjects.filter((subject) => matchingCourseIds.has(subject.id)).sort((left, right) => left.code.localeCompare(right.code))[0];
    setYearLevel(value);
    setCourseId(firstCourse?.id ?? "");
    setSelectedKeys([]);
  };

  const toggleGroup = (group: SectionGroup) => {
    if (getIssue(group)) return;
    if (selectedKeys.includes(group.key)) {
      setSelectedKeys((current) => current.filter((key) => key !== group.key));
      return;
    }
    if (getConflict(group)) return;
    const loadStatus = selectedClasses.has(classFor(group))
      ? "within"
      : assignmentLoadStatus(selectedFaculty, currentLoad + selectedUnits, group.units);
    if (selectedFaculty && isFacultyLoadBlocked(loadStatus)) {
      toast.error(
        "Unit limit reached",
        loadStatus === "pro_bono_used"
          ? `${selectedFaculty.name} already has a final Pro-Bono assignment. Choose another instructor.`
          : `${selectedFaculty.name} would carry ${currentLoad + selectedUnits + group.units} of ${projectedLoad.ceiling} units (basic load + overload). Choose another instructor for ${group.courseCode} ${group.sectionName}.`,
      );
      return;
    }
    setSelectedKeys((current) => [...current, group.key]);
  };

  const selectableCourseGroupKeys = (() => {
    const keys: string[] = [];
    const classes = new Set(queuedClasses);
    let units = currentLoad;

    courseGroups.forEach((group) => {
      const key = classFor(group);
      const alreadyCounted = classes.has(key);
      if (
        getIssue(group) === null
        && getConflict(group, keys) === null
        && (alreadyCounted || !isFacultyLoadBlocked(assignmentLoadStatus(selectedFaculty, units, group.units)))
      ) {
        keys.push(group.key);
        if (!alreadyCounted) units += group.units;
        classes.add(key);
      }
    });

    return keys;
  })();
  const allSelectableGroupsSelected = selectableCourseGroupKeys.length > 0
    && selectableCourseGroupKeys.every((key) => selectedKeys.includes(key))
    && selectedKeys.filter((key) => courseGroups.some((group) => group.key === key)).length === selectableCourseGroupKeys.length;

  const selectAllGroups = () => {
    const courseGroupKeys = new Set(courseGroups.map((group) => group.key));
    if (allSelectableGroupsSelected) {
      setSelectedKeys((current) => current.filter((key) => !courseGroupKeys.has(key)));
      return;
    }

    setSelectedKeys((current) => [
      ...current.filter((key) => !courseGroupKeys.has(key)),
      ...selectableCourseGroupKeys,
    ]);
  };

  const addToAssignmentList = () => {
    if (!selectedFaculty || selectedGroups.length === 0) return;
    setAssignments((current) => [
      ...current,
      ...selectedGroups.map((group) => ({
        key: group.key,
        classKey: classFor(group),
        facultyId: selectedFaculty.id,
        facultyName: selectedFaculty.name,
        courseCode: group.courseCode,
        courseName: group.courseName,
        sectionName: group.sectionName,
        units: group.units,
        schedule: scheduleLabel(group),
        mode: modesLabel(group),
        scheduleIds: group.schedules.filter((schedule) => !schedule.facultyId).map((schedule) => schedule.id),
        conflict: getConflict(group),
      })),
    ]);
    setSelectedKeys([]);
  };

  const removalBlockedReason = (group: SectionGroup): string | null => {
    const assigned = group.schedules.filter((schedule) => schedule.facultyId);
    if (assigned.some((schedule) => schedule.status === "finalized")) return "A finalized schedule cannot be changed.";
    if (assigned.some((schedule) => schedule.facultyAssignmentDone)) return "Assignments are marked done. Choose Reassignment first.";
    if (!assigned.every(canManageScheduleFaculty)) {
      return assigned.some((schedule) => isProgramHeadOnlyMajorSchedule?.(schedule))
        ? "Only the Program Head can change this instructor."
        : "Only the assigned teaching department can change this instructor.";
    }
    return null;
  };

  const removeClassAssignment = async (group: SectionGroup) => {
    if (!onRemoveAssignment || removalBlockedReason(group)) return;
    const holder = group.schedules.find((schedule) => schedule.facultyId);
    const name = faculties.find((faculty) => faculty.id === holder?.facultyId)?.name ?? holder?.facultyName ?? "the instructor";
    const confirmed = await confirm({
      appearance: "workflow",
      title: "Remove instructor",
      message: `Remove ${name} from ${group.courseCode} ${group.sectionName}? Every meeting of this class loses its instructor, and it can be assigned again right away.`,
      eyebrow: "Reassignment",
      confirmLabel: "Remove instructor",
      variant: "danger",
    });
    if (!confirmed) return;
    await onRemoveAssignment(group.schedules.filter((schedule) => schedule.facultyId).map((schedule) => schedule.id));
  };

  const removeAssignment = (key: string) => setAssignments((current) => current.filter((assignment) => assignment.key !== key));

  const hasBlockedAssignments = checkedAssignments.some((assignment) => assignment.conflict
    || isFacultyLoadBlocked(assignment.loadStatus));

  const saveAssignments = async () => {
    if (hasBlockedAssignments) return;
    const byFaculty = new Map<string, AssignmentBatch>();
    checkedAssignments.forEach((assignment) => {
      const existing = byFaculty.get(assignment.facultyId);
      if (existing) existing.scheduleIds.push(...assignment.scheduleIds);
      else byFaculty.set(assignment.facultyId, { facultyId: assignment.facultyId, scheduleIds: [...assignment.scheduleIds] });
    });
    const success = await onAssign([...byFaculty.values()]);
    if (success) {
      // The list is applied: stop auto-saving and clear the stored progress.
      setDraftReady(false);
      if (draftScope) await draftStore.clear();
      onClose();
    }
  };

  if (!isOpen) return null;

  // Portaled so the fixed overlay is positioned against the viewport whatever wraps this page.
  return createPortal(
    <div className="assign-modal-overlay scheduler-dialog-overlay workflow-overlay" onClick={(event) => event.target === event.currentTarget && !isSaving && handleClose()}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="auto-assign-title" aria-describedby="auto-assign-description" aria-busy={isSaving} tabIndex={-1} className="assign-modal workflow-modal scheduler-dialog">
        <header className="workflow-header scheduler-dialog-header scheduler-brand-header">
          <span className="scheduler-dialog-icon"><UserCheck className="h-6 w-6" /></span>
          <div className="min-w-0 flex-1">
            <p className="scheduler-dialog-eyebrow">Instructor assignment</p>
            <h2 id="auto-assign-title" className="scheduler-dialog-title">Assign Instructors</h2>
            <p id="auto-assign-description" className="scheduler-dialog-description">Build your list, review teaching loads, then save the assignments.</p>
            <p className="sr-only">{steps[step - 1].title}. Step {step} of {steps.length}. {draftScope ? "Your list is saved automatically; instructors are assigned when you confirm." : "Nothing is saved until you confirm."}</p>
          </div>
          {draftScope && <AutoSaveIndicator state={draftStore.saveState} loading={!draftStore.loaded} loadFailed={draftStore.loadFailed} onRetry={draftStore.retry} />}
          <button type="button" onClick={handleClose} disabled={isSaving} aria-label="Close auto-assign" className="scheduler-dialog-close"><X className="h-5 w-5" /></button>
        </header>

        <WizardProgressStepper currentStep={step} steps={steps} ariaLabel="Auto-assign instructor steps" />

        <main className="assign-modal-body workflow-body" aria-busy={isSaving || draftPending} inert={isSaving || draftPending}>
          {step === 1 && (
            <div className="assign-columns assign-select-columns" data-instructors-collapsed={instructorsCollapsed}>
              <InstructorList faculties={faculties} departmentId={departmentId} facultyId={facultyId} facultyLoads={facultyLoads} onSelect={selectFaculty} collapsed={instructorsCollapsed} onToggleCollapsed={() => setInstructorsCollapsed((current) => !current)} />
              <section aria-label="Course and sections" className="assign-course-panel">
                <div className="assign-course-filters">
                  <SelectField label="Year level" value={yearLevel} onChange={selectYearLevel} options={[{ value: "1", label: "1st Year" }, { value: "2", label: "2nd Year" }, { value: "3", label: "3rd Year" }, { value: "4", label: "4th Year" }]} placeholder="Select year level" />
                  <SelectField label="Course" value={courseId} onChange={selectCourse} options={courseOptions.map((course) => {
                    const programs = courseProgramLabels.get(course.id);
                    return { value: course.id, label: `${course.code} - ${course.name}${programs ? ` (${programs})` : ""}` };
                  })} placeholder="Select course" />
                </div>
                <SectionTable groups={courseGroups} selectedKeys={selectedKeys} queuedKeys={queuedKeys} getIssue={getIssue} getConflict={getConflict} getConflictMeetings={getConflictMeetings} clashPartners={clashPartners} onToggle={toggleGroup} onSelectAll={selectAllGroups} selectAllChecked={allSelectableGroupsSelected} selectAllDisabled={selectableCourseGroupKeys.length === 0} onRemoveQueued={removeAssignment} onRemove={onRemoveAssignment ? removeClassAssignment : undefined} removalBlockedReason={removalBlockedReason} busy={isSaving} />
                <div className="assign-selection-actions" data-selected={selectedGroups.length > 0}>
                  {selectedFaculty ? (
                    <div className="assign-selection-summary" role="status">
                      <div className="assign-selection-who">
                        <ProfileAvatar src={selectedFaculty.profilePicture} alt="" className="h-8 w-8 shrink-0 rounded-full" iconClassName="h-4 w-4" />
                        <div className="min-w-0">
                          <p className="assign-selected-title">{selectedGroups.length ? `${plural(selectedGroups.length, 'section')} selected` : 'No sections selected'}<span className="assign-selected-units">{selectedGroups.length > 0 && ` · +${plural(selectedUnits, 'unit')}`}</span></p>
                          <p className="assign-selected-name">{selectedFaculty.name}</p>
                        </div>
                      </div>
                      <div className="assign-selection-load">
                        <p className="assign-selection-load-label">Projected load <strong className="tabular-nums">{currentLoad + selectedUnits} / {projectedLoad.ceiling} units</strong></p>
                        {selectedUnits > 0 && currentLoad + selectedUnits > projectedLoad.ceiling && (
                          <p className="text-xs font-semibold text-amber-800">Final Pro-Bono assignment requires confirmation.</p>
                        )}
                        <span className="assign-load-track assign-load-track-lg" aria-hidden="true">
                          <span className={`${projectedLoad.barClass} opacity-40`} style={{ width: `${projectedLoad.percentage}%` }} />
                          <span className={`${projectedLoad.barClass} assign-load-current`} style={{ width: `${projectedLoad.ceiling > 0 ? Math.min(100, (currentLoad / projectedLoad.ceiling) * 100) : 0}%` }} />
                        </span>
                      </div>
                      {projectedLoad.tier !== null && <span className={`assign-tier-chip ${projectedLoad.badgeClass}`}>{projectedLoad.tier === 'basic' ? LOAD_TIER_LABELS.basic : projectedLoad.label}</span>}
                    </div>
                  ) : (
                    <p className="assign-selection-empty">Select an instructor to see which sections they can take.</p>
                  )}
                  <button type="button" onClick={addToAssignmentList} disabled={selectedGroups.length === 0} className="assign-button assign-button-primary">
                    <Plus className="h-4 w-4" /> {selectedGroups.length ? `Add ${plural(selectedGroups.length, "section")} to list` : "Add to list"}
                  </button>
                </div>
              </section>
            </div>
          )}

          {step === 2 && <ReviewAssignments assignments={checkedAssignments} faculties={faculties} facultyLoads={facultyLoads} onRemove={removeAssignment} />}

          {step === 3 && <ConfirmAssignments assignments={checkedAssignments} faculties={faculties} facultyLoads={facultyLoads} blocked={hasBlockedAssignments} onEdit={() => setStep(2)} />}
        </main>

        <footer className="workflow-footer">
          <p role="status" className="sr-only">{isSaving ? 'Saving assignments…' : ''}</p>
          {step === 3 ? (
            <ConfirmValidationSummary assignments={checkedAssignments}faculties={faculties} facultyLoads={facultyLoads} />
          ) : step === 1 && assignments.length > 0 ? (
            <p role="status" className="workflow-footer-help assign-pending-summary">
              <ListChecks className="h-4 w-4 shrink-0" />
              {plural(assignments.length, "section")} pending · {plural(new Set(assignments.map((assignment) => assignment.facultyId)).size, "instructor")}
            </p>
          ) : (
            <p className="workflow-footer-help">{STEP_HELP[step]}</p>
          )}
          <div className="workflow-footer-buttons">
            <button type="button" onClick={() => step > 1 ? setStep((current) => current - 1) : handleClose()} disabled={isSaving} className="assign-button assign-button-secondary">
              {step > 1 ? <><ChevronLeft className="h-4 w-4" /> Back</> : "Cancel"}
            </button>
            {step === 1 && (
              <button type="button" onClick={() => setStep(2)} disabled={draftPending || assignments.length === 0} className="assign-button assign-button-primary">
                Review {assignments.length > 0 && `(${assignments.length})`} <ChevronRight className="h-4 w-4" />
              </button>
            )}
            {step === 2 && (
              <button type="button" onClick={() => setStep(3)} disabled={draftPending || assignments.length === 0} className="assign-button assign-button-primary">
                Continue <ChevronRight className="h-4 w-4" />
              </button>
            )}
            {step === 3 && (
              <button type="button" onClick={saveAssignments} disabled={isSaving || draftPending || assignments.length === 0 || hasBlockedAssignments} className="assign-button assign-button-primary">
                {isSaving ? <LoadingSpinner className="h-4 w-4" /> : <Save className="h-4 w-4" />} {isSaving ? "Saving..." : "Save Assignments"}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

type EmploymentFilter = "all" | "full-time" | "part-time";

const EMPLOYMENT_FILTERS: [EmploymentFilter, string][] = [
  ["all", "All"],
  ["full-time", "Full-time"],
  ["part-time", "Part-time"],
];

const employmentRank = (faculty: Faculty): number =>
  faculty.employmentType === "full-time" ? 0 : faculty.employmentType === "part-time" ? 1 : 2;

function InstructorList({ faculties, departmentId, facultyId, facultyLoads, onSelect, collapsed, onToggleCollapsed }: { faculties: Faculty[]; departmentId: number | null; facultyId: string; facultyLoads: Map<string, number>; onSelect: (id: string) => void; collapsed: boolean; onToggleCollapsed: () => void }) {
  const [search, setSearch] = useState("");
  const [employment, setEmployment] = useState<EmploymentFilter>("all");
  const normalizedDepartmentId = departmentId === null ? null : Number(departmentId);
  const visibleFaculties = useMemo(
    () => faculties.filter((faculty) => normalizedDepartmentId !== null
      && faculty.departmentId !== null
      && faculty.departmentId !== undefined
      && Number(faculty.departmentId) === normalizedDepartmentId),
    [faculties, normalizedDepartmentId],
  );
  const query = search.trim().toLowerCase();
  const searchedFaculties = useMemo(
    () => visibleFaculties.filter((faculty) => {
      return query === "" || [faculty.name, faculty.departmentCode, faculty.departmentName, faculty.programCode]
        .some((value) => (value ?? "").toLowerCase().includes(query));
    }),
    [query, visibleFaculties],
  );
  const employmentCounts = useMemo(() => ({
    all: searchedFaculties.length,
    "full-time": searchedFaculties.filter((faculty) => faculty.employmentType === "full-time").length,
    "part-time": searchedFaculties.filter((faculty) => faculty.employmentType === "part-time").length,
  }), [searchedFaculties]);
  const matchingFaculties = useMemo(
    () => employment === "all"
      ? [...searchedFaculties].sort((a, b) => employmentRank(a) - employmentRank(b))
      : searchedFaculties.filter((faculty) => faculty.employmentType === employment),
    [employment, searchedFaculties],
  );
  const selectedFaculty = facultyId ? faculties.find((faculty) => faculty.id === facultyId) : undefined;
  const selectedLoad = selectedFaculty ? facultyLoads.get(selectedFaculty.id) ?? 0 : 0;
  const selectedDisplay = selectedFaculty ? loadDisplay(selectedFaculty, selectedLoad) : null;
  return (
    <aside aria-label="Instructor selection" className="assign-instructor-panel" data-collapsed={collapsed}>
      {/* Rendered only while collapsed, and shown by CSS only on narrow screens (the full list below is hidden then). */}
      {collapsed && <button type="button" onClick={onToggleCollapsed} aria-expanded={false} aria-controls="assign-instructor-panel-body" aria-label={selectedFaculty ? `Show instructor list (selected: ${selectedFaculty.name})` : "Show instructor list"} className="assign-instructor-rail" title={selectedFaculty ? `${selectedFaculty.name} · ${selectedLoad} / ${selectedDisplay?.ceiling} units. Show instructors` : "Show instructors"}>
        <PanelLeftOpen className="assign-rail-icon h-4 w-4 shrink-0" aria-hidden="true" />
        {selectedFaculty ? (
          <>
            <ProfileAvatar src={selectedFaculty.profilePicture} alt="" className="h-8 w-8 shrink-0 rounded-full" iconClassName="h-4 w-4" />
            <span className="assign-rail-text">
              <span className="assign-rail-name">{selectedFaculty.name}</span>
              <span className="assign-rail-meta tabular-nums">{selectedLoad} / {selectedDisplay?.ceiling} units</span>
            </span>
          </>
        ) : (
          <span className="assign-rail-text"><span className="assign-rail-name">Choose instructor</span></span>
        )}
      </button>}
      <div id="assign-instructor-panel-body" className="assign-instructor-body">
      <div className="assign-panel-heading">
        <Users className="h-4 w-4 text-[#701522]" aria-hidden="true" /> Instructor
        <span className="assign-count-pill">
          {query || employment !== "all" ? `${matchingFaculties.length} of ${visibleFaculties.length}` : visibleFaculties.length}
        </span>
        <button type="button" onClick={onToggleCollapsed} aria-expanded={true} aria-controls="assign-instructor-panel-body" aria-label="Hide instructor list" title="Hide instructor list" className="assign-panel-collapse">
          <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="assign-instructor-search relative shrink-0 px-3 pt-2.5">
        <Search className="pointer-events-none absolute left-[22px] top-[22px] h-4 w-4 text-[#7A6E67]" />
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search instructors"
          aria-label="Search instructors to assign"
          className="assign-input h-9 w-full pl-8 pr-8 text-xs"
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch("")}
            aria-label="Clear instructor search"
            className="absolute right-5 top-[20px] rounded p-0.5 text-[#7A6E67] hover:bg-[#F5E9EA] hover:text-[#4A0D16]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <div role="group" aria-label="Filter instructors by employment type" className="assign-segments">
        {EMPLOYMENT_FILTERS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setEmployment(value)}
            aria-pressed={employment === value}
            className="assign-segment"
          >
            {label}{' '}
            <span className="assign-segment-count tabular-nums">{employmentCounts[value]}</span>
          </button>
        ))}
      </div>
      <div className="assign-instructor-scroll" role="region" aria-label="Instructors" tabIndex={0}>
        <ul className="assign-instructor-list">
          {matchingFaculties.map((faculty) => {
            const load = facultyLoads.get(faculty.id) ?? 0;
            const display = loadDisplay(faculty, load);
            const selected = faculty.id === facultyId;
            const employmentText = employmentLabel(faculty.employmentType);
            return <li key={faculty.id}>
              <button type="button" onClick={() => onSelect(faculty.id)} aria-pressed={selected} className="assign-instructor-option" style={{ contentVisibility: 'auto', containIntrinsicSize: '64px' }}>
                <span className="assign-instructor-avatar" aria-hidden="true">
                  <ProfileAvatar src={faculty.profilePicture} alt="" className="h-8 w-8 shrink-0 rounded-full" iconClassName="h-4 w-4" />
                  {selected && <span className="assign-instructor-check"><Check size={10} strokeWidth={3.5} /></span>}
                </span>
                <span className="assign-instructor-identity">
                  <span className="assign-instructor-name">{faculty.name}</span>
                  <span className="assign-instructor-meta">
                    <span className="assign-employment-chip" data-type={faculty.employmentType ?? 'unknown'}>{employmentText ?? 'Employment not recorded'}</span>
                    {faculty.status === 'inactive' && <span className="assign-employment-chip" data-type="inactive">Inactive</span>}
                  </span>
                </span>
                <span className="assign-instructor-units" title="Teaching load">
                  <span className="sr-only">Teaching load </span>
                  <span className={display.tier && display.tier !== 'basic' ? display.textClass : undefined}>{load} / {display.ceiling} units</span>
                </span>
                <span className="assign-instructor-load">
                  <span className="assign-load-track" aria-hidden="true"><span className={display.barClass} style={{width: `${display.percentage}%`}} /></span>
                  {display.tier !== 'basic' && <span className={`assign-load-notice ${display.textClass}`}>{display.label}</span>}
                </span>
              </button>
            </li>;
          })}
        </ul>
        {matchingFaculties.length === 0 && (
          <p className="px-3 py-8 text-center text-xs font-semibold text-[#625a54]">
            {query && searchedFaculties.length === 0 && visibleFaculties.length > 0
              ? `No instructor matches “${search.trim()}”.`
              : employment !== "all" && searchedFaculties.length > 0
                ? `No ${employment} instructors here.`
                : "No instructors in this group."}
          </p>
        )}
      </div>
      </div>
    </aside>
  );
}

function SelectField({ label, value, onChange, options, placeholder, allValue }: { label: string; value: string; onChange: (value: string) => void; options: { value: string; label: string }[]; placeholder: string; allValue?: string }) {
  return <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{label}<div className="relative mt-1"><select value={value} onChange={(event) => onChange(event.target.value)} className="assign-input h-10 w-full appearance-none truncate px-3 pr-8 text-sm font-semibold normal-case tracking-normal"><option value={allValue ?? ""}>{placeholder}</option>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select><ChevronDown className="pointer-events-none absolute right-2.5 top-3 h-4 w-4 text-[#7A6E67]" /></div></label>;
}

function SectionTable({ groups, selectedKeys, queuedKeys, getIssue, getConflict, getConflictMeetings, clashPartners, onToggle, onSelectAll, selectAllChecked, selectAllDisabled, onRemoveQueued, onRemove, removalBlockedReason, busy }: { groups: SectionGroup[]; selectedKeys: string[]; queuedKeys: Set<string>; getIssue: (group: SectionGroup) => string | null; getConflict: (group: SectionGroup) => string | null; getConflictMeetings: (group: SectionGroup) => Set<string>; clashPartners: Map<string, string[]>; onToggle: (group: SectionGroup) => void; onSelectAll: () => void; selectAllChecked: boolean; selectAllDisabled: boolean; onRemoveQueued: (key: string) => void; onRemove?: (group: SectionGroup) => void; removalBlockedReason: (group: SectionGroup) => string | null; busy: boolean }) {
  const columns = useMemo<ColumnDef<SectionGroup>[]>(() => [
    {
      id: "selected",
      header: () => <span className="sr-only">Select</span>,
      size: 44,
      enableSorting: false,
      meta: { stopRowClick: true },
      cell: ({ row }) => {
        const selected = selectedKeys.includes(row.original.key);
        return (
          <label className="assign-section-checkbox"><input type="checkbox" aria-label={`Select ${row.original.courseCode} ${row.original.sectionName}`} aria-describedby={`assignment-availability-${row.original.key}`} checked={selected} disabled={busy || Boolean(getIssue(row.original)) || (!selected && Boolean(getConflict(row.original)))} onChange={() => onToggle(row.original)} /></label>
        );
      },
    },
    {
      accessorKey: "sectionName",
      header: "Section",
      size: 104,
      cell: ({ row }) => <span className="assign-section-name">{row.original.sectionName}</span>,
    },
    {
      id: "schedule",
      header: "Schedule",
      enableSorting: false,
      cell: ({ row }) => {
        const clashing = getIssue(row.original) ? new Set<string>() : getConflictMeetings(row.original);
        return (
          <span className="assign-section-meetings">
            {scheduleEntries(row.original).map((entry) => {
              const partners = [...new Set(entry.scheduleIds.flatMap((id) => clashPartners.get(id) ?? []))];
              const red = partners.length > 0 || entry.scheduleIds.some((id) => clashing.has(id));
              return (
                <span key={entry.label} className="assign-section-meeting">
                  {red
                    ? <span className="rounded bg-rose-100 px-1 py-0.5 font-bold text-rose-700 ring-1 ring-rose-200" title={partners.length ? `Conflicts with ${partners.join(", ")}` : "Conflicts for this instructor"}>{entry.label}</span>
                    : entry.label}
                </span>
              );
            })}
          </span>
        );
      },
    },
    {
      id: "room",
      header: "Room",
      size: 128,
      enableSorting: false,
      cell: ({ row }) => (
        <span className="assign-section-meetings assign-section-rooms">
          {scheduleEntries(row.original).map((entry) => (
            <span key={entry.label} className="assign-section-meeting" title={entry.roomLabel}>{entry.roomLabel}</span>
          ))}
        </span>
      ),
    },
    {
      accessorKey: "units",
      header: "Unit",
      size: 64,
      meta: { align: "center" as const },
      cell: ({ row }) => <span className="assign-section-units">{row.original.units}</span>,
    },
    {
      id: "availability",
      accessorFn: (group) => getIssue(group) ?? getConflict(group) ?? "Available",
      header: "Availability",
      size: 248,
      cell: ({ row }) => {
        const issue = getIssue(row.original);
        const conflict = issue ? null : getConflict(row.original);
        if (conflict) {
          return (
            <div id={`assignment-availability-${row.original.key}`} className="assign-availability">
              {isAvailabilityWarning(conflict)
                ? <span className="assign-status assign-status-warning"><Clock size={13} aria-hidden="true" />{AVAILABILITY_WARNING_TITLE}</span>
                : <span className="assign-status assign-status-conflict"><AlertTriangle size={13} aria-hidden="true" />Conflict</span>}
              <details className="assign-conflict-details" onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}><summary>View reason<span className="sr-only"> for {row.original.sectionName}</span></summary><p>{conflict}</p></details>
            </div>
          );
        }
        const blocks = issue ? [] : [...new Set(row.original.schedules.flatMap((schedule) => clashPartners.get(schedule.id) ?? []))];
        const kind = !issue ? 'available' : row.original.assignedFacultyId ? 'assigned' : issue.startsWith('Queued') ? 'queued' : 'unavailable';
        const detail = issue ? issue.replace(/^Assigned Instructor: /, '') : null;
        const StatusIcon = { available: CheckCircle2, assigned: UserCheck, queued: ListChecks, unavailable: Ban }[kind];
        return (
          <div id={`assignment-availability-${row.original.key}`} className="assign-availability">
            <span className={`assign-status assign-status-${kind}`}>
              <StatusIcon size={13} aria-hidden="true" />
              {{ available: 'Available', assigned: row.original.schedules.some((schedule) => schedule.proBono) ? 'Pro-Bono' : 'Assigned', queued: 'On list', unavailable: 'Unavailable' }[kind]}
            </span>
            {detail && <span className="assign-status-detail" title={detail}>{detail}</span>}
            {blocks.length > 0 && <span className="assign-status-detail assign-status-detail-conflict">Conflicts with {blocks.join(", ")}</span>}
          </div>
        );
      },
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      size: 52,
      enableSorting: false,
      meta: { align: "right" as const, stopRowClick: true },
      cell: ({ row }: { row: { original: SectionGroup } }) => {
        const queued = queuedKeys.has(row.original.key);
        if (!queued && (!onRemove || !row.original.assignedFacultyId)) return null;
        const blocked = queued ? null : removalBlockedReason(row.original);
        return (
          <div className="flex justify-end">
            <TableActionButton
              label={queued ? "Remove from list" : blocked ?? "Remove instructor"}
              aria-label={queued ? `Remove ${row.original.courseCode} ${row.original.sectionName}` : `Remove instructor from ${row.original.courseCode} ${row.original.sectionName}`}
              variant="neutral"
              disabled={Boolean(blocked) || busy}
              onClick={(event) => {
                event.stopPropagation();
                if (queued) onRemoveQueued(row.original.key);
                else onRemove?.(row.original);
              }}
            >
              <X size={15} />
            </TableActionButton>
          </div>
        );
      },
    },
  ], [busy, clashPartners, getConflict, getConflictMeetings, getIssue, onRemove, onRemoveQueued, onToggle, queuedKeys, removalBlockedReason, selectedKeys]);

  const table = useDataTable({
    data: groups,
    columns,
    pageSize: false,
    getRowId: (group) => group.key,
  });

  return (
    <section aria-label="Section selection" className="assign-section-panel">
      <div className="assign-sections-heading">
        <div className="assign-panel-title"><Layers3 className="h-4 w-4 text-[#701522]" aria-hidden="true" /> Sections <span className="assign-count-pill">{groups.length}</span></div>
        <div className="assign-sections-tools">
          {selectedKeys.length > 0 && <span className="assign-selected-pill">{selectedKeys.length} selected</span>}
          <label className="assign-select-all" data-disabled={selectAllDisabled}><input type="checkbox" checked={selectAllChecked} onChange={onSelectAll} disabled={selectAllDisabled} /> Select all available</label>
        </div>
      </div>
      {groups.length === 0 ? <div className="flex flex-1 flex-col items-center justify-center gap-1 p-6 text-center"><Layers3 className="h-6 w-6 text-[#D7CCC1]" /><p className="text-sm font-semibold text-[#3f342e]">No sections to assign</p><p className="text-xs text-[#625a54]">Pick another course or year level.</p></div> : (
        <DataTable
          table={table}
          variant="embedded"
          className="flex min-h-0 flex-1 flex-col"
          scrollClassName="assign-section-scroll"
          tableClassName="assign-sections-table"
          ariaLabel="Sections"
          onRowClick={onToggle}
          rowClassName={(group) => {
            if (getIssue(group)) return "!cursor-not-allowed assign-row-locked";
            const conflict = getConflict(group);
            const selected = selectedKeys.includes(group.key) ? " assign-row-selected" : "";
            if (conflict) return `${isAvailabilityWarning(conflict) ? "assign-row-warning" : "assign-row-conflict"}${selected}`;
            return selected.trim();
          }}
        />
      )}
    </section>
  );
}

function ReviewAssignments({ assignments, faculties, facultyLoads, onRemove }: { assignments: QueuedAssignment[]; faculties: Faculty[]; facultyLoads: Map<string, number>; onRemove: (key: string) => void }) {
  const [search, setSearch] = useState("");
  const [showSortMenu, setShowSortMenu] = useState(false);
  const [sortMode, setSortMode] = useState<"name" | "sections" | "load">("name");
  const facultyGroups = [...new Set(assignments.map((assignment) => assignment.facultyId))].map((facultyId) => ({
    facultyId,
    faculty: faculties.find((item) => item.id === facultyId),
    items: assignments.filter((assignment) => assignment.facultyId === facultyId),
  }));
  const filteredGroups = facultyGroups
    .filter(({ faculty, items }) => {
      const query = search.trim().toLowerCase();
      if (!query) return true;
      return [faculty?.name, faculty?.departmentCode, faculty?.departmentName, ...items.flatMap((item) => [item.courseCode, item.courseName, item.sectionName])]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query));
    })
    .sort((left, right) => {
      if (sortMode === "sections") return right.items.length - left.items.length;
      if (sortMode === "load") return (facultyLoads.get(right.facultyId) ?? 0) - (facultyLoads.get(left.facultyId) ?? 0);
      return (left.faculty?.sortName ?? left.faculty?.name ?? left.items[0].facultyName).localeCompare(right.faculty?.sortName ?? right.faculty?.name ?? right.items[0].facultyName);
    });
  const [selectedFacultyId, setSelectedFacultyId] = useState(facultyGroups[0]?.facultyId ?? "");
  const selectedGroup = facultyGroups.find((group) => group.facultyId === selectedFacultyId) ?? filteredGroups[0] ?? facultyGroups[0];

  useEffect(() => {
    if (!selectedGroup && facultyGroups[0]) setSelectedFacultyId(facultyGroups[0].facultyId);
    else if (selectedGroup && !filteredGroups.some((group) => group.facultyId === selectedGroup.facultyId) && filteredGroups[0]) setSelectedFacultyId(filteredGroups[0].facultyId);
  }, [filteredGroups, facultyGroups, selectedGroup]);

  if (assignments.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
        <ListChecks className="h-7 w-7 text-slate-300" />
        <p className="text-sm font-bold text-slate-700">The assignment list is empty</p>
        <p className="text-xs text-slate-500">Go back and add sections to an instructor.</p>
      </div>
    );
  }

  return (
    <div className="assign-columns assign-review-columns">
      <aside aria-label="Queued instructors" className="assign-review-instructors">
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-3">
          <Users className="h-4 w-4 text-[#4e0a10]" />
          <h4 className="text-sm font-black text-slate-900">Instructors</h4>
          <span className="ml-auto rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">{facultyGroups.length}</span>
        </div>
        <div className="flex shrink-0 gap-2 border-b border-slate-100 px-3 pb-3">
          <label className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search instructor, course, section" aria-label="Search instructors" className="h-9 w-full rounded-lg border border-slate-200 pl-8 pr-2 text-xs outline-none transition focus:border-[#C9952A] focus:ring-2 focus:ring-[#C9952A]/25" />
          </label>
          <div className="relative">
            <button type="button" onClick={() => setShowSortMenu((current) => !current)} aria-label="Sort instructors" aria-expanded={showSortMenu} title="Sort instructors" className={`flex h-9 items-center rounded-lg border px-2.5 transition ${showSortMenu ? "border-[#4e0a10]/30 bg-[#4e0a10]/5 text-[#4e0a10]" : "border-slate-200 text-slate-500 hover:bg-slate-50"}`}>
              <SlidersHorizontal className="h-4 w-4" />
            </button>
            {showSortMenu && (
              <div className="absolute right-0 top-full z-20 mt-1 w-40 origin-top-right rounded-lg border border-slate-200 bg-white p-1 shadow-lg motion-safe:animate-dropdownIn">
                {([["name", "Name"], ["sections", "Most sections"], ["load", "Highest load"]] as const).map(([value, label]) => (
                  <button key={value} type="button" onClick={() => { setSortMode(value); setShowSortMenu(false); }} className={`block w-full rounded-md px-2.5 py-2 text-left text-xs font-semibold ${sortMode === value ? "bg-[#4e0a10]/5 text-[#4e0a10]" : "text-slate-600 hover:bg-slate-50"}`}>{label}</button>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
          {filteredGroups.map(({ facultyId, faculty, items }) => {
            const load = facultyLoads.get(facultyId) ?? 0;
            const display = loadDisplay(faculty, load);
            const selected = selectedGroup?.facultyId === facultyId;
            return (
              <button key={facultyId} type="button" onClick={() => setSelectedFacultyId(facultyId)} aria-pressed={selected} className={`w-full rounded-lg border p-2.5 text-left transition-colors ${selected ? "border-[#4e0a10]/40 bg-[#4e0a10]/[0.04] ring-1 ring-[#4e0a10]/20" : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"}`}>
                <div className="flex items-center gap-2.5">
                  <ProfileAvatar src={faculty?.profilePicture} className="h-9 w-9 shrink-0 rounded-full border border-slate-200" iconClassName="h-4 w-4" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-black text-slate-900">{faculty?.name ?? items[0].facultyName}</span>
                    <span className="block truncate text-[11px] text-slate-500">{faculty?.departmentCode ?? faculty?.departmentName ?? "Instructor"} &middot; {plural(items.length, "section")}</span>
                  </span>
                </div>
                <div className="mt-2 flex items-center gap-1.5 text-[11px]">
                  <span className="mr-auto font-semibold tabular-nums text-slate-600">{load} / {display.ceiling} units</span>
                  <ConflictCountBadge items={items} />
                  <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${display.badgeClass}`}>{display.label}</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100"><span className={`block h-full rounded-full ${display.barClass}`} style={{ width: `${display.percentage}%` }} /></div>
              </button>
            );
          })}
          {filteredGroups.length === 0 && <p className="px-3 py-8 text-center text-xs font-semibold text-slate-500">No matching instructors.</p>}
        </div>
        {search.trim() && <div className="shrink-0 border-t border-slate-100 px-3 py-2 text-[11px] text-slate-500">Showing {filteredGroups.length} of {facultyGroups.length} instructors</div>}
      </aside>

      {selectedGroup ? (() => {
        const { facultyId, faculty, items } = selectedGroup;
        const load = facultyLoads.get(facultyId) ?? 0;
        const display = loadDisplay(faculty, load);
        const name = faculty?.name ?? items[0].facultyName;
        return (
          <section aria-label="Queued sections" className="assign-course-panel">
            <div className="assign-review-heading">
              <div className="flex min-w-0 items-center gap-3">
                {faculty?.profilePicture ? <img src={faculty.profilePicture} alt="" className="h-12 w-12 shrink-0 rounded-full border border-slate-200 object-cover" /> : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-400"><UserRound className="h-6 w-6" /></span>}
                <div className="min-w-0">
                  <h4 className="truncate text-base font-black text-slate-900">{name}</h4>
                  <p className="truncate text-xs text-slate-500">{faculty?.departmentCode ?? faculty?.departmentName ?? "Instructor"} &middot; {plural(items.length, "section")} on the list</p>
                </div>
              </div>
              <div>
                <div className="flex items-baseline justify-between text-xs">
                  <span className="font-semibold text-slate-500">Load after saving</span>
                  <span className="font-black tabular-nums text-slate-900">{load} <span className="font-medium text-slate-500">/ {display.ceiling}</span></span>
                </div>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100"><span className={`block h-full rounded-full ${display.barClass}`} style={{ width: `${display.percentage}%` }} /></div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <ConflictCountBadge items={items} large />
                <span className={`inline-flex w-fit rounded-md border px-2 py-1 text-xs font-bold ${display.badgeClass}`}>{display.label}</span>
              </div>
            </div>

            <AssignmentItemsTable
              items={items}
              onRemove={onRemove}
              className="flex min-h-0 flex-1 flex-col"
              scrollClassName="min-h-0 flex-1 overflow-auto"
            />

            <p className="flex shrink-0 items-start gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-600">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              Basic Load plus overload allowance is the maximum teaching load.
            </p>
          </section>
        );
      })() : (
        <section className="flex items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-8 text-sm font-semibold text-slate-500">Select an instructor to review their assignments.</section>
      )}
    </div>
  );
}

function ConflictCountBadge({ items, large = false }: { items: QueuedAssignment[]; large?: boolean }) {
  const count = items.filter((item) => item.conflict).length;
  if (count === 0) return null;
  return (
      <span className={`inline-flex w-fit items-center gap-1 border border-red-200 bg-red-50 font-bold text-red-700 ${large ? "rounded-md px-2 py-1 text-xs" : "rounded px-1.5 py-0.5 text-[10px]"}`}>
      <AlertTriangle className={large ? "h-3.5 w-3.5" : "h-3 w-3"} /> {plural(count, "conflict")}
    </span>
  );
}

function AssignmentItemsTable({ items, onRemove, showTotal = false, className, scrollClassName }: { items: QueuedAssignment[]; onRemove?: (key: string) => void; showTotal?: boolean; className?: string; scrollClassName?: string }) {
  const columns = useMemo<ColumnDef<QueuedAssignment>[]>(() => [
    {
      id: "course",
      accessorKey: "courseCode",
      header: "Course",
      meta: { cellClassName: "align-top" },
      cell: ({ row }) => (
        <>
          <p className="text-sm font-black text-slate-900">{row.original.courseCode}</p>
          <p className="assign-course-name">{row.original.courseName}</p>
          {row.original.proBono && (
            <span className="inline-flex rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-xs font-semibold text-amber-800">
              {row.original.loadStatus === "confirm_pro_bono" ? "Final Pro-Bono · confirmation required" : "Pro-Bono"}
            </span>
          )}
          {isFacultyLoadBlocked(row.original.loadStatus) && (
            <p className="text-xs font-semibold text-rose-700">
              {row.original.loadStatus === "pro_bono_used" ? "Final Pro-Bono already assigned" : "Teaching load exceeds the allowed limit"}
            </p>
          )}
        </>
      ),
    },
    { id: "section", accessorKey: "sectionName", header: "Section", meta: { cellClassName: "align-top text-sm font-bold text-slate-800" } },
    {
      id: "schedule",
      accessorKey: "schedule",
      header: "Schedule",
      enableSorting: false,
      meta: { cellClassName: "align-top font-medium leading-5 text-slate-600" },
      cell: ({ row }) => (
        <>
          {row.original.schedule}
          {row.original.conflict && (
            <span className="mt-1 flex w-fit items-center gap-1 rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[11px] font-semibold text-rose-700" title={row.original.conflict}>
              <AlertTriangle className="h-3 w-3 shrink-0" /> {row.original.conflict}
            </span>
          )}
        </>
      ),
    },
    { id: "mode", accessorKey: "mode", header: "Mode", meta: { cellClassName: "whitespace-nowrap align-top text-slate-600" } },
    {
      id: "units",
      accessorKey: "units",
      header: "Units",
      meta: { align: "right", cellClassName: "align-top text-sm font-black tabular-nums text-slate-800" },
      ...(showTotal ? { footer: () => <span className="font-black tabular-nums text-slate-900">{items.reduce((total, item) => total + (item.addedUnits ?? item.units), 0)}</span> } : {}),
    },
    ...(onRemove ? [{
      id: "actions",
      header: "Actions",
      size: 80,
      enableSorting: false,
      meta: { align: "right" as const, cellClassName: "align-top" },
      cell: ({ row }: { row: { original: QueuedAssignment } }) => (
        <div className="flex justify-end">
          <TableActionButton label="Remove from list" aria-label={`Remove ${row.original.courseCode} ${row.original.sectionName}`} variant="neutral" onClick={() => onRemove(row.original.key)}>
            <X size={15} />
          </TableActionButton>
        </div>
      ),
    } satisfies ColumnDef<QueuedAssignment>] : []),
  ], [items, onRemove, showTotal]);

  const withFooterLabel = showTotal
    ? columns.map((column, index) => (index === 0 ? { ...column, footer: () => <span className="text-slate-500">Units added</span> } : column))
    : columns;

  const table = useDataTable({ data: items, columns: withFooterLabel, pageSize: false, getRowId: (item) => item.key });

  return (
    <DataTable
      table={table}
      variant="embedded"
      density="compact"
      className={className}
      scrollClassName={scrollClassName}
      tableClassName="assign-review-table"
      ariaLabel="Queued assignments"
      emptyTitle="No sections on the list."
      emptyDescription=""
    />
  );
}

function ConfirmAssignments({ assignments, faculties, facultyLoads, blocked, onEdit }: { assignments: QueuedAssignment[]; faculties: Faculty[]; facultyLoads: Map<string, number>; blocked: boolean; onEdit: () => void }) {
  const groups = [...new Set(assignments.map((assignment) => assignment.facultyId))].map((facultyId) => ({
    facultyId,
    faculty: faculties.find((item) => item.id === facultyId),
    items: assignments.filter((assignment) => assignment.facultyId === facultyId),
  }));
  const [expandedIds, setExpandedIds] = useState<string[]>(groups[0] ? [groups[0].facultyId] : []);
  const totalUnits = assignments.reduce((total, assignment) => total + (assignment.addedUnits ?? assignment.units), 0);
  const overloaded = groups.filter(({ facultyId, faculty }) => isPastBasicLoad(faculty, facultyLoads.get(facultyId) ?? 0));
  const requiresProBonoConfirmation = assignments.some((assignment) => assignment.loadStatus === "confirm_pro_bono");
  const allExpanded = groups.length > 0 && expandedIds.length === groups.length;

  const toggleGroup = (facultyId: string) => setExpandedIds((current) => current.includes(facultyId)
    ? current.filter((id) => id !== facultyId)
    : [...current, facultyId]);

  return (
    <div className="assign-confirm-content">
      <section className="assign-confirm-summary">
        <div className="flex items-start gap-3">
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${blocked ? 'bg-red-50 text-red-700' : requiresProBonoConfirmation ? 'bg-amber-50 text-amber-800' : 'bg-emerald-100 text-emerald-700'}`}>
            {blocked || requiresProBonoConfirmation ? <AlertTriangle className="h-5 w-5" /> : <CheckCircle2 className="h-5 w-5" />}
          </span>
          <div>
            <h3 className="text-base font-black text-slate-900">{blocked ? 'Resolve issues before saving' : 'Ready to save'}</h3>
            <p className="mt-0.5 text-xs leading-5 text-slate-600">
              {blocked ? assignments.some(assignment => assignment.conflict) ? 'Remove conflicting assignments before saving.' : 'Resolve the teaching load warnings before saving.' : requiresProBonoConfirmation
                ? "Confirm the final Pro-Bono assignments that exceed the unit limit."
                : overloaded.length
                ? "Some loads go past Basic Load and use the overload allowance."
                : "Every instructor stays within Basic Load."}
            </p>
          </div>
        </div>
        <ConfirmMetric icon={<Users className="h-4 w-4" />} value={groups.length} label={groups.length === 1 ? "Instructor" : "Instructors"} />
        <ConfirmMetric icon={<Layers3 className="h-4 w-4" />} value={assignments.length} label={assignments.length === 1 ? "Section" : "Sections"} />
        <ConfirmMetric icon={<BookOpen className="h-4 w-4" />} value={totalUnits} label="Total units" />
        <ConfirmMetric icon={<Scale className="h-4 w-4" />} value={requiresProBonoConfirmation ? "Final Pro-Bono" : overloaded.length ? `${overloaded.length} using overload` : "Within load"} label="Load status" warn={requiresProBonoConfirmation} />
      </section>

      <section className="flex shrink-0 flex-col gap-2">
        <div className="flex items-center justify-between gap-3 px-1">
          <h4 className="text-[11px] font-black uppercase tracking-wide text-slate-500">Assignments by instructor</h4>
          {groups.length > 1 && (
            <button type="button" onClick={() => setExpandedIds(allExpanded ? [] : groups.map((group) => group.facultyId))} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-bold text-[#4e0a10] hover:bg-[#4e0a10]/5">
              {allExpanded ? "Collapse all" : "Expand all"}
              <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${allExpanded ? "-rotate-180" : ""}`} />
            </button>
          )}
        </div>

        {groups.map(({ facultyId, faculty, items }) => {
          const expanded = expandedIds.includes(facultyId);
          const load = facultyLoads.get(facultyId) ?? 0;
          const display = loadDisplay(faculty, load);
          const name = faculty?.name ?? items[0].facultyName;
          return (
            <article key={facultyId} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <button type="button" onClick={() => toggleGroup(facultyId)} aria-expanded={expanded} aria-label={`${expanded ? "Collapse" : "Expand"} ${name}`} className="flex min-w-[200px] flex-1 items-center gap-3 text-left">
                  <ProfileAvatar src={faculty?.profilePicture} alt={name} className="h-10 w-10 shrink-0 rounded-full" iconClassName="h-5 w-5" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-black text-slate-900">{name}</span>
                    <span className="mt-0.5 block truncate text-xs text-slate-500">{faculty?.departmentCode ?? faculty?.departmentName ?? "Instructor"} &middot; {plural(items.length, "section")}</span>
                  </span>
                </button>
                <div className="text-right">
                  <p className="text-sm font-black tabular-nums text-slate-900">{load} <span className="font-medium text-slate-500">/ {display.ceiling} units</span></p>
                  <span className="mt-0.5 inline-flex items-center gap-1">
                    <ConflictCountBadge items={items} />
                    <span className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-bold ${display.badgeClass}`}>{display.label}</span>
                  </span>
                </div>
                <TableActionButton label="Edit assignments" aria-label={`Edit assignments for ${name}`} variant="edit" onClick={onEdit}><Pencil size={15} /></TableActionButton>
                <button type="button" onClick={() => toggleGroup(facultyId)} aria-hidden="true" tabIndex={-1} className="rounded-lg p-2 text-slate-500 hover:bg-slate-50"><ChevronDown className={`h-4 w-4 transition-transform duration-200 ${expanded ? "-rotate-180" : ""}`} /></button>
              </div>
              {expanded && (
                <div className="border-t border-slate-100 motion-safe:animate-dropdownIn">
                  <AssignmentItemsTable items={items} showTotal />
                </div>
              )}
            </article>
          );
        })}
      </section>
    </div>
  );
}

function ConfirmValidationSummary({ assignments, faculties, facultyLoads }: { assignments: QueuedAssignment[]; faculties: Faculty[]; facultyLoads: Map<string, number> }) {
  const facultyIds = [...new Set(assignments.map((assignment) => assignment.facultyId))];
  const overloadCount = facultyIds.filter((facultyId) => isPastBasicLoad(
    faculties.find((item) => item.id === facultyId),
    facultyLoads.get(facultyId) ?? 0,
  )).length;
  const totalUnits = assignments.reduce((total, assignment) => total + (assignment.addedUnits ?? assignment.units), 0);
  const needsConfirmation = assignments.some((assignment) => assignment.loadStatus === "confirm_pro_bono");
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold text-slate-600">
      <span className={`flex items-center gap-1.5 ${needsConfirmation ? "text-[#8A5A12]" : ""}`}>
        {needsConfirmation ? <AlertTriangle className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5 text-emerald-600" />}
        {needsConfirmation ? "Final Pro-Bono requires confirmation" : overloadCount ? `${plural(overloadCount, "instructor")} using overload` : "All within Basic Load"}
      </span>
      <span className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-emerald-600" /> {plural(assignments.length, "section")}</span>
      {assignments.some((assignment) => assignment.conflict) && (
        <span className="flex items-center gap-1.5 text-rose-700">
          <AlertTriangle className="h-3.5 w-3.5" /> {plural(assignments.filter((assignment) => assignment.conflict).length, "conflict")} · remove to save
        </span>
      )}
      <span className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-emerald-600" /> {plural(totalUnits, "unit")} to save</span>
    </div>
  );
}

function ConfirmMetric({ icon, value, label, warn = false }: { icon: React.ReactNode; value: string | number; label: string; warn?: boolean }) {
  return (
    <div className="assign-confirm-metric">
      <span className={warn ? 'text-amber-800' : 'text-primary'} aria-hidden="true">{icon}</span>
      <div className="min-w-0">
        <p className={`truncate text-base font-black tabular-nums ${warn ? "text-amber-700" : "text-slate-900"}`}>{value}</p>
        <p className="truncate text-[11px] font-semibold text-slate-500">{label}</p>
      </div>
    </div>
  );
}
