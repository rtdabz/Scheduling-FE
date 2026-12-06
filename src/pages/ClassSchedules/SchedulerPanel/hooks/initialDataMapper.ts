import { heldDesignation } from "../../../../lib/designations";
import { formatPersonName, personSortName } from "../../../../lib/personName";
import { isRevisionStatus, isSubmissionStatus } from "../../../../lib/submissionStatus";
import { DAYS, slotToTimeStr } from "../constants";
import {
  configureTimeGrid,
  DAY_NAME_TO_INDEX,
  slotToTime24h,
  timeToSlot as timeStrToSlot,
} from "../../../../lib/timeGrid";
import type { TimeGridConfigInput } from "../../../../lib/timeGrid";
import type {
  ApiCourseRecord,
  ApiDepartmentRecord,
  ApiFacultyRecord,
  ApiRoomRecord,
  ApiScheduleRecord,
  ApiSectionRecord,
  ApiSubjectRecord,
  ApiSemesterRecord,
  Department,
  Faculty,
  Room,
  ScheduleItem,
  ScheduleSignatories,
  Section,
  Subject,
  Semester,
  UserSummary
} from "../types";
import { normalizeAdministrativePost } from "../types";

export interface SchedulerCacheData {
  rooms: Room[];
  sections: Section[];
  subjects: Subject[];
  faculties: Faculty[];
  activeSemester: Semester | null;
  departments: Department[];
  users: UserSummary[];
  schedules: ScheduleItem[];
  fieldCourseAssignmentEnabled: boolean;
  fieldCourseCodes: string[];
  schedulingReady: boolean;
  canEditProgramIds?: number[] | null;
  hasDean: boolean;
  schedulesTruncated?: boolean;
  /** Meetings beyond the schedule limit, reduced to what conflict checks read. Never rendered. */
  occupancy?: ScheduleItem[];
}

export interface InitialDataResponse {
  active_semester: ApiSemesterRecord | null;
  rooms: ApiRoomRecord[];
  courses?: ApiCourseRecord[];
  /** Read-only metadata for retained timetable rows, excluded from course selectors. */
  schedule_course_references?: ApiCourseRecord[];
  subjects?: ApiSubjectRecord[];
  faculties: ApiFacultyRecord[];
  sections: ApiSectionRecord[];
  schedules: ApiScheduleRecord[];
  schedules_truncated?: boolean;
  /** When `schedules` is cut at the limit: every other visible meeting, in compact form, for conflict checks. */
  schedule_occupancy?: ApiScheduleRecord[];
  /** Recorded signatories keyed by submission id (an empty list when there are none). */
  schedule_signatories?: Record<string, ScheduleSignatories> | ScheduleSignatories[];
  departments: ApiDepartmentRecord[];
  scheduling_ready?: boolean;
  can_edit_program_ids?: number[];
  has_dean?: boolean;
  users: UserSummary[];
  field_course_assignment_enabled?: boolean;
  field_course_codes?: string[];
  resource_slot_limits?: { online: number; field: number } | null;
  time_grid?: TimeGridConfigInput | null;
}

export { slotToTime24h, timeStrToSlot };
export const dayMapToIndex = DAY_NAME_TO_INDEX;

export const normalizeYearLevel = (yearLevel: string | number): Section["yearLevel"] => {
  const year = Number(yearLevel);
  return year === 1 || year === 2 || year === 3 || year === 4 ? year : 1;
};

export const toNumber = (value: number | string | null | undefined): number => {
  const parsedValue = Number(value);
  return Number.isFinite(parsedValue) ? parsedValue : 0;
};

export const hasUsableSchedulerCache = (data: SchedulerCacheData | undefined): data is SchedulerCacheData => {
  return Boolean(
    data
      && Array.isArray(data.rooms)
      && Array.isArray(data.sections)
      && Array.isArray(data.subjects)
      && Array.isArray(data.faculties)
      && Array.isArray(data.departments)
      && Array.isArray(data.users)
      && Array.isArray(data.schedules)
      && typeof data.fieldCourseAssignmentEnabled === "boolean"
      && Array.isArray(data.fieldCourseCodes)
  );
};

const numberOrUndefined = (value: number | string | null | undefined): number | undefined => {
  if (value === null || value === undefined || value === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const warnedUnknownDays = new Set<string>();

const isGecServiceCourse = (course: ApiCourseRecord | ApiSubjectRecord): boolean => (
  (course.course_code ?? course.subject_code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").startsWith("GEC")
  || (course.categories ?? []).some((category) => category.name.toLowerCase() === "gec")
);

export const mapApiScheduleToItem = (item: ApiScheduleRecord): ScheduleItem => {
  const rawDay = String(item.day ?? "");
  const resolvedDayIndex = dayMapToIndex[rawDay] ?? dayMapToIndex[rawDay.trim()];
  const dayIndex = resolvedDayIndex ?? 0;
  if (resolvedDayIndex === undefined && !warnedUnknownDays.has(rawDay)) {
    warnedUnknownDays.add(rawDay);
    console.warn(`[scheduler] Unrecognized schedule day "${rawDay}"; falling back to ${DAYS[0]}.`);
  }
  const startSlot = timeStrToSlot(item.start_time);
  const endSlot = timeStrToSlot(item.end_time);
  const durationSlots = endSlot - startSlot;
  const courseId = item.course_id?.toString() ?? item.subject_id?.toString() ?? "";
  const sectionId = item.section_id?.toString() ?? "";
  const fallbackId = [
    item.semester_id ?? "semester",
    sectionId || "section",
    courseId || "course",
    item.day ?? "day",
    item.start_time ?? "start",
    item.end_time ?? "end",
    item.meeting_type ?? "meeting",
    item.meeting_index ?? "index",
  ].join(":");

  let roomName = "";
  if (item.room) {
    if (item.room.room_code === "ONLINE") roomName = "Online";
    else if (item.room.room_code === "FIELD") roomName = "Field";
    else roomName = item.room.room_code ?? "";
  }
  if (!roomName && item.mode === "online") roomName = "Online";
  if (!roomName && item.mode === "field") roomName = "Field";
  if (!roomName && item.mode === "on-site" && item.room_id == null) roomName = "Room TBA";

  let roomIdStr = item.room_id == null ? "" : item.room_id.toString();
  if (item.room?.room_code === "ONLINE" || (item.room_id == null && item.mode === "online")) roomIdStr = "online";
  else if (item.room?.room_code === "FIELD") roomIdStr = "field";
  else if (item.room_id == null && item.mode === "on-site") roomIdStr = "tba";

  const courseCode = item.course?.course_code ?? item.subject?.course_code ?? item.subject?.subject_code ?? "";
  const courseName = item.course?.course_name ?? item.subject?.course_name ?? item.subject?.subject_name ?? "";
  const courseType = item.course?.course_category ?? item.subject?.course_category ?? item.subject?.subject_category ?? "major";

  return {
    id: item.id?.toString() ?? fallbackId,
    amendmentId: item.schedule_amendment_id ?? null,
    semesterId: Number(item.semester_id),
    departmentId: Number(item.department_id),
    programId: item.section?.program_id != null ? Number(item.section.program_id)
      : item.program_id != null ? Number(item.program_id) : null,
    courseId,
    subjectId: courseId,
    courseCode,
    subjectCode: courseCode,
    courseName,
    subjectName: courseName,
    courseType,
    subjectType: courseType,
    lectureUnits: toNumber(item.course?.lecture_hours ?? item.subject?.lecture_hours),
    laboratoryUnits: toNumber(item.course?.lab_hours ?? item.subject?.lab_hours),
    totalUnits: toNumber(item.course?.units ?? item.subject?.units),
    sectionName: item.section?.section_name ?? "",
    programCode: (item.section?.program ?? item.program)?.code ?? null,
    roomName,
    day: DAYS[dayIndex] ?? DAYS[0],
    startTime: slotToTimeStr(startSlot),
    endTime: slotToTimeStr(endSlot),
    mode: item.mode ?? "on-site",
    facultyName: item.faculty ? formatPersonName(item.faculty) : null,
    facultyId: (item.faculty_id ?? item.faculty?.id) != null
      ? String(item.faculty_id ?? item.faculty?.id)
      : null,
    facultyAssignmentDone: Boolean(item.faculty_assignment_done),
    proBono: Boolean(item.pro_bono && (item.faculty_id ?? item.faculty?.id) != null),
    instructorAssignmentVisible: item.instructor_assignment_visible,
    delegationReturnedFromDepartmentId: item.delegation_returned_from_department_id ?? null,
    sectionTeachingDepartmentId: item.section_teaching_department_id ?? null,
    sectionTeachingProgramId: item.section_teaching_program_id ?? null,
    status: item.status,
    dayIndex,
    startSlot,
    durationSlots,
    sectionId,
    roomId: roomIdStr,
    isHybrid: !!item.is_hybrid,
    preferredPattern: item.preferred_pattern ?? null,
    splitGroupId: item.split_group_id ?? null,
    meetingType: item.meeting_type ?? null,
    meetingIndex: item.meeting_index ?? 1,
    createdById: item.created_by != null ? Number(item.created_by) : item.created_by,
    creatorIdentity: item.creator_identity,
    signatories: item.signatories,
  };
};

/**
 * Map schedule rows and give each submitted row the officials recorded on its submission, so prints
 * of past schedules keep their original signatories. Rows share one object per submission.
 */
export const mapApiSchedulesWithSignatories = (
  records: ApiScheduleRecord[],
  signatories: InitialDataResponse["schedule_signatories"],
): ScheduleItem[] => {
  const bySubmission = signatories && !Array.isArray(signatories) ? signatories : {};
  return records.map((record) => {
    const item = mapApiScheduleToItem(record);
    const recorded = record.signatories_submission_id != null ? bySubmission[String(record.signatories_submission_id)] : undefined;
    return recorded ? { ...item, signatories: recorded } : item;
  });
};

export const generatedScheduleSectionId = (
  currentSectionId: string,
  schedules: ScheduleItem[],
): string => {
  const generatedSectionIds = new Set(
    schedules.map((schedule) => schedule.sectionId).filter(Boolean),
  );

  if (generatedSectionIds.has(currentSectionId)) {
    return currentSectionId;
  }

  return schedules.find((schedule) => Boolean(schedule.sectionId))?.sectionId
    ?? currentSectionId;
};

export const mapApiCourse = (s: ApiCourseRecord): Subject => {
  const delegatedTo = s.teaching_department_id ?? null;
  const servesOwnCollege = delegatedTo === null && isGecServiceCourse(s) && s.department_id !== null;
  const teachingDepartment = delegatedTo !== null ? s.teaching_department : (servesOwnCollege ? s.department : null);

  return {
    id: s.id.toString(),
    code: s.course_code ?? s.subject_code ?? "",
    name: s.course_name ?? s.subject_name ?? "",
    units: toNumber(s.units),
    lectureHours: toNumber(s.lecture_hours),
    labHours: toNumber(s.lab_hours),
    classMinutesByCurriculum: s.class_minutes_by_curriculum ?? undefined,
    curriculumPlacements: s.curriculum_placements?.map((placement) => ({
      curriculumId: Number(placement.curriculum_id),
      yearLevel: normalizeYearLevel(placement.year_level),
      semester: placement.semester,
    })),
    category: ((s.course_category ?? s.subject_category) as string) === "major" ? "major" : "minor",
    semester: s.semester,
    departmentId: s.department_id ?? null,
    programId: s.program_id ?? null,
    teachingProgramId: s.teaching_program_id ?? null,
    delegatedOnly: Boolean(s.delegated_only),
    programCode: s.program?.code ?? null,
    teachingDepartmentId: delegatedTo ?? (servesOwnCollege ? s.department_id : null),
    ownTeachingDepartmentId: isGecServiceCourse(s) && s.department_id !== null ? s.department_id : null,
    teachingDepartmentCode: teachingDepartment?.department_code,
    teachingDepartmentName: teachingDepartment?.department_name,
    categories: s.categories ?? [],
    yearLevel: normalizeYearLevel(s.year_level),
    roomTypeRequired: s.room_type_required,
    status: s.status ?? "active"
  };
};

export const mapApiFaculty = (f: InitialDataResponse["faculties"][number]): Faculty => ({
  id: f.id.toString(),
  name: formatPersonName(f),
  sortName: personSortName(f),
  honorificPrefix: f.honorific_prefix ?? null,
  firstName: f.first_name,
  middleName: f.middle_name ?? null,
  lastName: f.last_name,
  suffix: f.suffix ?? null,
  credentials: f.credentials ?? null,
  profilePicture: f.profile_picture ?? null,
  employmentType: f.employment_type,
  administrativeRole: normalizeAdministrativePost(f.administrative_role),
  designations: (f.designations ?? []).map(heldDesignation),
  departmentId: f.department_id,
  departmentCode: f.department?.department_code,
  departmentName: f.department?.department_name,
  programId: f.program_id ?? null,
  programCode: f.program?.code ?? null,
  maxUnits: numberOrUndefined(f.max_units),
  deloadUnits: numberOrUndefined(f.deload_units),
  overloadUnits: numberOrUndefined(f.overload_units),
  assignedUnits: numberOrUndefined(f.assigned_units),
  staffingAssignedUnits: numberOrUndefined(f.staffing_assigned_units),
  hasConfirmedProBono: f.has_confirmed_pro_bono,
  requiredUnits: numberOrUndefined(f.required_units),
  unitCeiling: numberOrUndefined(f.unit_ceiling),
  status: f.status,
  availabilities: f.availabilities,
  availabilityMode: f.availability_mode ?? undefined,
  standardAvailabilities: f.standard_availabilities
});

export const mapApiSections = (
  sections: ApiSectionRecord[],
  semester: ApiSemesterRecord | null,
  includeAllTerms = false,
): Section[] =>
  sections
    .filter((s) => semester === null ? includeAllTerms : Number(s.semester_id) === Number(semester.id))
    .map((s): Section => ({
      id: s.id.toString(),
      name: s.section_name,
      yearLevel: normalizeYearLevel(s.year_level),
      semester: s.semester,
      departmentId: s.department_id,
      programId: s.program_id == null ? null : Number(s.program_id),
      programCode: s.program?.code ?? null,
      programName: s.program?.name ?? null,
      programMajor: s.program?.major ?? null,
      curriculumId: s.curriculum_id == null ? null : Number(s.curriculum_id),
      curriculumName: s.curriculum?.name ?? null,
      semesterId: Number(s.semester_id),
      status: s.status ?? "active",
      submissionStatus: isSubmissionStatus(s.submission_status) ? s.submission_status : "draft",
      revisionStatus: isRevisionStatus(s.revision_status) ? s.revision_status : "initial",
      resetSinceSubmission: s.schedule_reset_since_submission === true,
    }));

export const mapInitialData = (
  initialData: InitialDataResponse,
  options: { isVpaa: boolean; userDepartmentId?: number | null; includeAllTerms?: boolean },
): SchedulerCacheData => {
  configureTimeGrid(initialData.time_grid);

  let apiRooms = initialData.rooms;
  if (!options.isVpaa && options.userDepartmentId) {
    apiRooms = apiRooms.filter(
      (r) => r.department_id === null
        || Number(r.department_id) === Number(options.userDepartmentId)
        || (r.grant_windows?.length ?? 0) > 0
    );
  }
  apiRooms = [...apiRooms].sort(
    (a, b) => Number((a.grant_windows?.length ?? 0) > 0) - Number((b.grant_windows?.length ?? 0) > 0)
  );

  const mappedRooms = apiRooms.map((r): Room => ({
    id: r.id.toString(),
    name: r.room_code,
    building: r.building,
    departmentId: r.department_id,
    roomType: r.room_type,
    status: r.status,
    ...(r.allow_lecture_usage ? { allowLectureUsage: true } : {}),
    ...(r.grant_windows?.length ? { grantWindows: r.grant_windows } : {}),
    ...(r.lent_windows?.length ? { lentWindows: r.lent_windows } : {}),
  }));

  const rawCourses = initialData.courses ?? initialData.subjects ?? [];
  const offeredIds = new Set(rawCourses.map((course) => String(course.id)));
  const mappedSubjects = [
    ...rawCourses,
    ...(initialData.schedule_course_references ?? [])
      .filter((course) => !offeredIds.has(String(course.id)))
      .map((course) => ({ ...course, delegated_only: true })),
  ].map(mapApiCourse);

  const mappedFaculties = initialData.faculties.map(mapApiFaculty);

  const semester = initialData.active_semester;
  const filteredSections = mapApiSections(initialData.sections, semester, options.includeAllTerms);

  const filteredSchedules = mapApiSchedulesWithSignatories(
    initialData.schedules.filter((item) =>
      semester === null ? options.includeAllTerms : Number(item.semester_id) === Number(semester.id)),
    initialData.schedule_signatories,
  );

  return {
    rooms: mappedRooms,
    subjects: mappedSubjects,
    faculties: mappedFaculties,
    activeSemester: semester,
    departments: initialData.departments,
    users: initialData.users,
    sections: filteredSections,
    schedules: filteredSchedules,
    fieldCourseAssignmentEnabled: !!initialData.field_course_assignment_enabled,
    fieldCourseCodes: initialData.field_course_codes ?? [],
    schedulingReady: initialData.scheduling_ready !== false,
    canEditProgramIds: initialData.can_edit_program_ids?.map(Number) ?? null,
    hasDean: initialData.has_dean !== false,
    schedulesTruncated: initialData.schedules_truncated === true,
    occupancy: semester ? mapOccupancy(initialData.schedule_occupancy, semester.id) : [],
  };
};

export const mapOccupancy = (
  rows: ApiScheduleRecord[] | undefined,
  semesterId?: number | string | null,
): ScheduleItem[] => (rows ?? [])
  .filter((item) => semesterId == null || Number(item.semester_id) === Number(semesterId))
  .map(mapApiScheduleToItem);

/**
 * The meetings conflict checks run against: every loaded row, plus the occupancy rows not loaded in
 * full. Occupancy rows carry ids only, so their course and section names are filled in from the lookups
 * for conflict messages.
 */
export const withConflictOccupancy = (
  schedules: ScheduleItem[],
  occupancy: ScheduleItem[],
  subjects: Subject[],
  sections: Section[],
): ScheduleItem[] => {
  if (occupancy.length === 0) return schedules;
  const loaded = new Set(schedules.map((schedule) => schedule.id));
  const subjectsById = new Map(subjects.map((subject) => [String(subject.id), subject]));
  const sectionsById = new Map(sections.map((section) => [String(section.id), section]));
  const extra = occupancy
    .filter((item) => !loaded.has(item.id))
    .map((item) => {
      const subject = subjectsById.get(item.courseId ?? "");
      const section = sectionsById.get(item.sectionId);
      if (!subject && !section) return item;
      const code = item.courseCode || subject?.code || "";
      const name = item.courseName || subject?.name || "";
      return {
        ...item,
        courseCode: code,
        subjectCode: code,
        courseName: name,
        subjectName: name,
        sectionName: item.sectionName || section?.name || "",
      };
    });
  return extra.length === 0 ? schedules : [...schedules, ...extra];
};

/** Replace one section's rows with its complete set from the server, keeping every other row. */
export const replaceSectionSchedules = (
  schedules: ScheduleItem[],
  sectionId: string,
  sectionRows: ScheduleItem[],
): ScheduleItem[] => {
  const incoming = new Set(sectionRows.map((row) => row.id));
  return [
    ...schedules.filter((schedule) => schedule.sectionId !== sectionId && !incoming.has(schedule.id)),
    ...sectionRows,
  ];
};
