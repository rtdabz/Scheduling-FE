import { usePeriodConfirmation } from "../../../../hooks/usePeriodConfirmation";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { scopeDemoKey } from '../../../../lib/demoAccess';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Compass,
  HelpCircle,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
  X,
} from "lucide-react";
import api from "../../../../lib/api";
import { EDITABLE_STATUSES } from "../../../../lib/scheduleStatuses";
import { useToast } from "../../../../context/ToastContext";
import { withProBonoConfirmation } from "../../../../lib/proBonoConfirmation";
import { useWorkflowGuide } from "../../../../hooks/useWorkflowGuide";
import { useLiveRevision } from "../../../../hooks/useLiveRefresh";
import { getStoredUser } from "../../../../lib/storedUser";
import { generatorGuideSteps } from "../workflowGuideContent";
import { announceJoyrideStart } from "../../../../onboarding/joyrideTour";
import { mapApiCourse } from "../hooks/initialDataMapper";
import type {
  ApiCourseRecord,
  ApiRoomRecord,
  ApiScheduleRecord,
  Course,
  ScheduleItem,
  Section,
  Semester,
} from "../types";
import RecommendedAdjustmentPanel from "./RecommendedAdjustmentPanel";
import DraftIssuesPanel from "./DraftIssuesPanel";
import {
  applyDraftOptions,
  componentRequiredDaysContext,
  componentRequiredDaysPayload,
  draftReviewErrorMessage,
  fetchDraftReview,
  stillUnplaced,
  type DraftIssue,
  type DraftOption,
} from "./draftReview";
import GenerationGuide from "./GenerationGuide";
import { yearLabel } from "./yearLabel";
import { GUIDE_CHAPTER_FOR_STEP } from "./generationGuideContent";
import { APPLY_ALL_RECOMMENDATION_ID } from "./recommendationGroups";
import { resolveGenerationChanges } from "./generationChanges";
import {
  applyAdjustments,
  applyYearLevelAdjustments,
  recommendationTarget,
  describeAdjustment,
  type GenerationAdjustment,
  type GenerationRecommendation,
} from "./yearLevelGenerationFailure";
import type { DeliveryModeOption, GenerationScope } from "./generationTypes";
import {
  getYearLevelScheduleState,
  type YearLevelScheduleState,
} from "./yearLevelGenerationEligibility";
import {
  balancedSplitSettingsOf,
  isBalancedSplitSchedulingEligible,
  hasLectureAndLaboratoryComponents,
  isConfiguredFieldCourse,
} from "../schedulingConfigurationEligibility";
import { useGenerationRun, type GenerationResult } from "../hooks/useGenerationRun";
import { useServerDraft } from "../hooks/useServerDraft";
import AutoSaveIndicator from "../AutoSaveIndicator";
import {
  getCachedData,
  hasCachedData,
  loadCachedData,
  setCachedData,
} from "../../../../lib/dataCache";
import { placeCourse, type SchedulingRoomSettings } from "../courseSlotPlan";
import {
  EMPTY_COURSE_DEFAULTS,
  componentDaysSummary,
  formatComponentRequiredDays,
  normalizeComponentRequiredDays,
  type ComponentRequiredDays,
  type ConsecutiveDayRule,
  type CourseDefaults,
  type PreferredRoomOption,
} from "./courseClassConfig";
import {
  curriculumCoursesCacheKey,
  generatorRoomsCacheKey,
  schedulingSettingsCacheKey,
} from "./generatorCache";
import WizardProgressStepper from "./WizardProgressStepper";
import "./generator.css";
import ConfigurationStep from "./ConfigurationStep";
import type { SetupDraft } from "./ConfigurationStep";
import { orderDays } from "./generationTypes";
import { preferredDaysAfterSundayChange } from "./preferredDays";
import SetupCoursesStep from "./SetupCoursesStep";
import PlottedCourseBadge from "./PlottedCourseBadge";
import ReviewGenerateStep, { type ReviewCourseRow, type ReviewRule } from "./ReviewGenerateStep";
import ScheduleSummaryStep from "./ScheduleSummaryStep";
import SchedulingStatusPanel from "./SchedulingStatusPanel";
import WicarsSchedulingAssistant from "./WicarsSchedulingAssistant";
import { configureLabRoomType } from "../../../../lib/labRoomPolicy";

type Step = 1 | 2 | 3 | 4;
type CourseMode = DeliveryModeOption | "automatic";
type FixedGecSplitPattern = "MW" | "TTh";
type GecSplitPattern = FixedGecSplitPattern | "auto";
type SectionConfig = {
  courseIds: string[];
  locked: boolean;
  splitCourseIds: string[];
  gecSplitCourseIds: string[];
  hybridSplitCourseIds?: string[];
  gecSplitPatternsByCourseId: Record<string, GecSplitPattern>;
  modesByCourseId: Record<string, CourseMode>;
  preferredRoomsByCourseId?: Record<string, string>;
  /** Run-scoped Lecture/Laboratory Required Days; missing in old drafts. */
  componentRequiredDaysByCourseId?: Record<string, ComponentRequiredDays>;
};

type SettingsResponse = SchedulingRoomSettings & {
  forced_day_rules?: ForcedDayRule[];
  consecutive_day_rules?: ConsecutiveDayRule[];
  forced_day_courses?: ConstraintCourse[];
  field_course_assignment_enabled?: boolean;
  field_course_options?: ConstraintCourse[];
  field_course_codes?: string[];
  gec_split_schedule_override_enabled?: boolean;
  major_lecture_split_schedule_override_enabled?: boolean;
  lecture_lab_schedule_override_enabled?: boolean;
  preferred_room_options?: PreferredRoomOption[];
  sunday_classes_enabled?: boolean;
  can_manage_sunday_classes?: boolean;
  sunday_class_count?: number;
};

type GeneratorSettings = SettingsResponse & { savedFieldCourseCodes: string[] };

type ConstraintCourse = { id: number; code: string; name: string };
type ForcedDayRule = { course_id: number; day: string };
type ApiViolation = {
  rule?: string;
  message?: string;
  course_code?: string;
  day?: string;
};

interface Props {
  onClose: () => void;
  sections: Section[];
  courses: Course[];
  activeSemester: Semester | null;
  departmentId: number | null;
  departmentLogoUrl?: string | null;
  existingSchedules: ScheduleItem[];
  onAccepted: (schedules?: ApiScheduleRecord[]) => void | Promise<void>;
  onSectionsChanged?: () => void | Promise<void>;
  onSavingChange?: (saving: boolean) => void;
}

type WizardProps = Props & {
  /** Reopens the wizard on this browser's copy (after it was replaced by a newer server copy). */
  onReloadFromLocal?: () => void;
};

/** Wizard progress kept on the server; a generated timetable stays on its run until saved. */
interface GeneratorDraftPayload {
  step: number;
  year_level: number | null;
  active_section_id: string | null;
  target_section_ids: string[] | null;
  configs: Record<string, SectionConfig>;
  setup_draft: SetupDraft;
  course_defaults: CourseDefaults | null;
  run_id: string | null;
  /** Client time of the save, compared with this browser's local copy on restore. */
  saved_at: number | null;
}

/** Saved wizard progress as kept in this browser (and mapped from the server copy). */
interface SavedProgress {
  step?: Step;
  yearLevel?: number;
  activeSectionId?: string;
  targetSectionIds?: string[] | null;
  configs?: Record<string, SectionConfig>;
  setupDraft?: Partial<SetupDraft>;
  savedAt?: number;
  /** Generation run to re-attach; set only when this copy was taken from the server copy. */
  runId?: string;
}

const wizardSteps: Array<{ id: Step; title: string }> = [
  { id: 1, title: "Configuration" },
  { id: 2, title: "Setup Courses" },
  { id: 3, title: "Review & Generate" },
  { id: 4, title: "Schedule Summary" },
];
const lastStep: Step = 4;
const storageVersion = "v5";
const setupScopeLoadingMs = 2_500;
const defaultSetupDraft: SetupDraft = {
  completed: false,
  preferredDays: [],
  courseDefaults: EMPTY_COURSE_DEFAULTS,
  excludedCourseIds: [],
};
const courseDefaultsStorageKey = (departmentId: string | number | null | undefined) =>
  scopeDemoKey(`wicars.generator-course-defaults.v1.${departmentId ?? "none"}`);
const readSavedCourseDefaults = (key: string): CourseDefaults => {
  try {
    const saved = window.localStorage.getItem(key);
    const parsed = saved ? (JSON.parse(saved) as Partial<CourseDefaults>) : {};
    return { ...EMPTY_COURSE_DEFAULTS, ...parsed };
  } catch {
    return EMPTY_COURSE_DEFAULTS;
  }
};
const initializeRunRules = (settings: SettingsResponse): GeneratorSettings => ({
  ...settings,
  forced_day_rules: [],
  consecutive_day_rules: [],
  savedFieldCourseCodes: settings.field_course_codes ?? [],
});
const keepRunRules = (
  current: GeneratorSettings,
  next: SettingsResponse,
): GeneratorSettings => ({
  ...next,
  forced_day_rules: current.forced_day_rules ?? [],
  consecutive_day_rules: current.consecutive_day_rules ?? [],
  field_course_codes: current.field_course_codes ?? [],
  savedFieldCourseCodes: current.savedFieldCourseCodes,
});
const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(String) : [];
const formatSemester = (semester: Semester | null) =>
  semester
    ? `${semester.academic_year} - ${semester.semester.toUpperCase()} Semester`
    : "No active semester selected";
const normalizeGecPattern = (value: string | undefined): GecSplitPattern =>
  value === "MW" || value === "TTh" ? value : "auto";

/**
 * Generate Schedule. Progress is auto-saved; when a newer copy saved elsewhere is found on
 * opening, the wizard is reopened on it so it restores through its usual path.
 */
export default function YearLevelGenerateScheduleWorkflow(props: Props) {
  const [opening, setOpening] = useState(0);
  const reload = useCallback(() => setOpening((current) => current + 1), []);

  return <GenerateScheduleWizard key={opening} {...props} onReloadFromLocal={opening === 0 ? reload : undefined} />;
}

function GenerateScheduleWizard({
  onClose,
  sections,
  courses,
  activeSemester,
  departmentId,
  departmentLogoUrl,
  existingSchedules,
  onAccepted,
  onSectionsChanged,
  onSavingChange,
  onReloadFromLocal,
}: WizardProps) {
  const { toast } = useToast();
  const confirm = usePeriodConfirmation();
  const [step, setStep] = useState<Step>(1);
  const [stepDirection, setStepDirection] = useState<"forward" | "back">(
    "forward",
  );
  const goToStep = (next: Step) => {
    setStepDirection(next >= step ? "forward" : "back");
    setStep(next);
  };
  const [yearLevel, setYearLevel] = useState<number>(1);
  const [activeSectionId, setActiveSectionId] = useState("");
  const [targetSectionIds, setTargetSectionIds] = useState<string[] | null>(null);
  const [configs, setConfigs] = useState<Record<string, SectionConfig>>({});
  const [setupDraft, setSetupDraft] = useState<SetupDraft>(defaultSetupDraft);
  const [settings, setSettings] = useState<GeneratorSettings | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [loadingSettings, setLoadingSettings] = useState(false);
  const [applying, setApplying] = useState(false);
  const applyingRef = useRef(false);
  const startingGenerationRef = useRef(false);
  const [rooms, setRooms] = useState<ApiRoomRecord[]>([]);
  const run = useGenerationRun();
  const generating = run.isActive;
  const [draft, setDraft] = useState<{
    result: GenerationResult;
    rows: ApiScheduleRecord[];
  } | null>(null);
  const preview = useMemo(
    () =>
      draft !== null && draft.result === run.result
        ? draft.rows
        : (run.result?.schedules ?? []),
    [draft, run.result],
  );
  const generatedSections = useMemo(() => {
    const sectionNames = new Map(sections.map(({ id, name }) => [String(id), name]));
    return new Map(preview.map((meeting) => {
      const id = String(meeting.section_id);
      return [id, sectionNames.get(id) ?? meeting.section?.section_name ?? `Section ${id}`];
    }));
  }, [preview, sections]);
  const unplacedCourses = useMemo(
    () => run.result?.unplaced_courses ?? [],
    [run.result],
  );
  const needsReview = run.result?.status === "partial";
  const [review, setReview] = useState<{
    rows: ApiScheduleRecord[];
    issues: DraftIssue[] | null;
    error: string | null;
  } | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const currentReview = review !== null && review.rows === preview ? review : null;
  const draftIssues: DraftIssue[] | null = needsReview
    ? (currentReview?.issues ?? null)
    : [];
  const failure = run.failure?.provisional ? null : run.failure;
  const runError = run.status === "failed" && failure === null
    ? run.errorMessage ?? "Generation failed. Try again."
    : null;
  const generationChanges = useMemo(
    () => resolveGenerationChanges(run.result),
    [run.result],
  );
  const generationRecommendations = useMemo(
    () => run.result?.recommendations ?? [],
    [run.result],
  );

  const storageKey = useMemo(
    () =>
      scopeDemoKey(`wicars.year-level-wizard.${storageVersion}.${departmentId ?? "none"}.${activeSemester?.id ?? "none"}`),
    [activeSemester?.id, departmentId],
  );
  const defaultsStorageKey = courseDefaultsStorageKey(departmentId);
  const departmentSections = useMemo(
    () =>
      sections.filter(
        (section) =>
          departmentId !== null &&
          Number(section.departmentId) === Number(departmentId),
      ),
    [departmentId, sections],
  );
  const availableSections = useMemo(
    () =>
      departmentSections.filter(
        (section) =>
          section.status === "active" &&
          (!activeSemester || Number(section.semesterId) === Number(activeSemester.id)),
      ),
    [activeSemester, departmentSections],
  );
  const availableYears = useMemo(
    () =>
      [
        ...new Set(
          availableSections.map((section) => Number(section.yearLevel)),
        ),
      ].sort(),
    [availableSections],
  );
  const availableYearsKey = availableYears.join(",");
  const scopedSections = useMemo(
    () =>
      availableSections.filter(
        (section) => Number(section.yearLevel) === yearLevel,
      ),
    [availableSections, yearLevel],
  );
  const targetSections = useMemo(
    () =>
      targetSectionIds === null
        ? scopedSections
        : scopedSections.filter((section) =>
            targetSectionIds.includes(String(section.id)),
          ),
    [scopedSections, targetSectionIds],
  );
  const scheduledSectionIds = useMemo(
    () =>
      new Set(
        existingSchedules
          .filter(
            (schedule) =>
              !activeSemester ||
              Number(schedule.semesterId) === Number(activeSemester.id),
          )
          .map((schedule) => String(schedule.sectionId)),
      ),
    [activeSemester, existingSchedules],
  );
  // Sections holding a schedule under review or approved: never a generation target.
  const lockedSectionIds = useMemo(
    () =>
      new Set(
        existingSchedules
          .filter(
            (schedule) =>
              (!activeSemester ||
                Number(schedule.semesterId) === Number(activeSemester.id)) &&
              !EDITABLE_STATUSES.includes(schedule.status),
          )
          .map((schedule) => String(schedule.sectionId)),
      ),
    [activeSemester, existingSchedules],
  );
  const yearLevelCurriculumId = useMemo(() => {
    const ids = Array.from(
      new Set(
        scopedSections
          .map((section) => section.curriculumId ?? null)
          .filter((id): id is number => id !== null),
      ),
    );
    return ids.length === 1 ? ids[0] : null;
  }, [scopedSections]);

  const curriculumReady =
    scopedSections.length > 0 &&
    yearLevelCurriculumId !== null &&
    scopedSections.every((section) => (section.curriculumId ?? null) !== null);

  const handleCurriculumApplied = async () => {
    setConfigs({});
    setSetupDraft({
      ...defaultSetupDraft,
      courseDefaults: readSavedCourseDefaults(defaultsStorageKey),
    });
    run.clear();
    await onSectionsChanged?.();
  };

  const courseVisibilityRevision = useLiveRevision(['courses', 'assignments', 'users']);
  const courseActor = getStoredUser();
  const coursesCacheKey =
    yearLevelCurriculumId !== null && departmentId !== null
      ? curriculumCoursesCacheKey(departmentId, yearLevelCurriculumId, `${courseActor?.role ?? 'user'}:${courseActor?.program_id ?? 'all'}`)
      : null;
  const [loadedCourses, setLoadedCourses] = useState<{ key: string; courses: Course[] | null } | null>(null);
  const curriculumCourses = coursesCacheKey === null ? null : loadedCourses?.key === coursesCacheKey
    ? loadedCourses.courses : getCachedData<Course[]>(coursesCacheKey) ?? null;

  useEffect(() => {
    if (coursesCacheKey === null || yearLevelCurriculumId === null || departmentId === null) return;

    let cancelled = false;
    const cached = getCachedData<Course[]>(coursesCacheKey);

    loadCachedData<Course[]>(coursesCacheKey, async () => {
      const response = await api.get<ApiCourseRecord[]>("/courses", {
        params: {
          department_id: departmentId,
          curriculum_id: yearLevelCurriculumId,
        },
      });

      return response.data.map(mapApiCourse);
    }, courseVisibilityRevision > 0)
      .then((list) => {
        if (!cancelled) setLoadedCourses({ key: coursesCacheKey, courses: list });
      })
      .catch(() => {
        if (!cancelled && !cached) setLoadedCourses({ key: coursesCacheKey, courses: null });
      });

    return () => {
      cancelled = true;
    };
  }, [coursesCacheKey, courseVisibilityRevision, departmentId, yearLevelCurriculumId]);

  const scopedCourses = useMemo(() => {
    const source = curriculumCourses ?? courses;
    const savedFieldCodes = new Set(settings?.savedFieldCourseCodes ?? []);

    // Each course carries the class minutes the year level's curriculum recorded on import.
    return source.map((course): Course => {
      const placed = placeCourse(course, yearLevelCurriculumId);
      return placed.roomTypeRequired !== "field" && isConfiguredFieldCourse(placed, savedFieldCodes)
        ? { ...placed, roomTypeRequired: "field" }
        : placed;
    }).filter(
      (course) =>
        Number(course.yearLevel) === yearLevel &&
        (!activeSemester || course.semester === activeSemester.semester) &&
        course.status === "active" &&
        (course.departmentId === null ||
          departmentId === null ||
          Number(course.departmentId) === Number(departmentId) ||
          isConfiguredFieldCourse(
            course,
            new Set(settings?.field_course_codes ?? []),
          )),
    );
  }, [
    activeSemester,
    courses,
    curriculumCourses,
    departmentId,
    settings?.field_course_codes,
    settings?.savedFieldCourseCodes,
    yearLevel,
    yearLevelCurriculumId,
  ]);
  const targetState = useMemo(
    () =>
      getYearLevelScheduleState(
        targetSections,
        existingSchedules,
        activeSemester?.id ?? null,
      ),
    [activeSemester?.id, existingSchedules, targetSections],
  );
  const yearStates = useMemo(
    () =>
      Object.fromEntries(
        availableYears.map((year) => [
          year,
          getYearLevelScheduleState(
            availableSections.filter(
              (section) => Number(section.yearLevel) === year,
            ),
            existingSchedules,
            activeSemester?.id ?? null,
          ),
        ]),
      ) as Record<number, YearLevelScheduleState>,
    [activeSemester?.id, availableSections, availableYears, existingSchedules],
  );
  const roomCodeById = useMemo(
    () =>
      new Map(rooms.map((room) => [String(room.id), room.room_code])),
    [rooms],
  );

  const forcedDaysByCourseId = useMemo(
    () =>
      new Map(
        (settings?.forced_day_rules ?? []).map((rule) => [
          Number(rule.course_id),
          rule.day,
        ]),
      ),
    [settings?.forced_day_rules],
  );
  const courseCountLabel = (count: number) =>
    `${count} course${count === 1 ? "" : "s"}`;
  const forcedDayCourseCount = new Set(
    (settings?.forced_day_rules ?? []).map((rule) => String(rule.course_id)),
  ).size;
  const consecutiveCourseCount = new Set(
    (settings?.consecutive_day_rules ?? []).map((rule) => String(rule.course_id)),
  ).size;
  const fieldCourseCount = scopedCourses.filter((course) => isConfiguredFieldCourse(course, new Set(settings?.field_course_codes ?? []))).length;
  const activeRules: ReviewRule[] = [
    { label: "Operating hours", detail: "Classes stay inside the open timeslots", kind: "core" },
    { label: "Room availability", detail: "No room is double-booked", kind: "core" },
    { label: "Laboratory requirements", detail: "Lab sessions go to lab rooms", kind: "core" },
    { label: "Conflict prevention", detail: "No section has two classes at once", kind: "core" },
    ...(forcedDayCourseCount
      ? [{ label: "Required days", detail: courseCountLabel(forcedDayCourseCount), kind: "setup" as const }]
      : []),
    ...(consecutiveCourseCount
      ? [{ label: "Consecutive days", detail: courseCountLabel(consecutiveCourseCount), kind: "setup" as const }]
      : []),
    ...(fieldCourseCount
      ? [{ label: "Field courses", detail: `${courseCountLabel(fieldCourseCount)} · meet in a field room`, kind: "setup" as const }]
      : []),
    ...(setupDraft.courseDefaults.allowFridaySaturdaySplit
      ? [{ label: "Friday + Saturday split", detail: "Split sessions may pair Fri and Sat", kind: "setup" as const }]
      : []),
  ];
  const excludedCourseIdSet = new Set(setupDraft.excludedCourseIds);
  const includedCourses = scopedCourses.filter(
    (course) => !excludedCourseIdSet.has(course.id),
  );

  const yearStatesRef = useRef(yearStates);
  const runYearLevel = run.status !== "idle" ? (run.meta?.yearLevel ?? null) : null;
  const runYearLevelRef = useRef(runYearLevel);
  useLayoutEffect(() => {
    yearStatesRef.current = yearStates;
    runYearLevelRef.current = runYearLevel;
  }, [runYearLevel, yearStates]);
  const [restoredDraftKey, setRestoredDraftKey] = useState<string | null>(null);

  // Progress is auto-saved to the server (per user, department and semester) and restored on reopen.
  const semesterIdForDraft = activeSemester ? Number(activeSemester.id) : null;
  const serverDraftParams = useMemo(
    () => departmentId !== null && semesterIdForDraft !== null
      ? { department_id: Number(departmentId), semester_id: semesterIdForDraft }
      : null,
    [departmentId, semesterIdForDraft],
  );
  const serverDraft = useServerDraft<GeneratorDraftPayload>("/schedule-generation-draft", serverDraftParams, true);
  const savedRunIdRef = useRef<string | null>(null);
  const runStatusRef = useRef(run.status);
  useEffect(() => { runStatusRef.current = run.status; }, [run.status]);
  // When the local copy was written, and whether the user has started working in this opening.
  const localSavedAtRef = useRef(0);
  const lastLocalJsonRef = useRef<string | null>(null);
  const interactedRef = useRef(false);
  const [serverSyncedKey, setServerSyncedKey] = useState<string | null>(null);

  /** Puts saved progress into the form; false when it no longer fits the available year levels. */
  const applySavedProgress = (
    parsed: SavedProgress,
    years: number[],
    savedDefaults: CourseDefaults,
    keepCourseChoices: boolean,
  ): boolean => {
    if (
      !parsed.yearLevel ||
      !years.includes(Number(parsed.yearLevel)) ||
      (runYearLevelRef.current !== null && Number(parsed.yearLevel) !== runYearLevelRef.current)
    ) {
      return false;
    }
    setYearLevel(Number(parsed.yearLevel));
    const savedStep: Step =
      parsed.step && parsed.step >= 1 && parsed.step <= lastStep
        ? parsed.step
        : 1;
    // The summary needs a generation result. Without a run attached, resume at Review & Generate;
    // a re-attached run moves the wizard on by itself. Generation never re-runs here.
    setStep(savedStep === lastStep && runStatusRef.current === "idle" && !savedRunIdRef.current ? 3 : savedStep);
    setActiveSectionId(parsed.activeSectionId ?? "");
    setTargetSectionIds(
      Array.isArray(parsed.targetSectionIds)
        ? stringList(parsed.targetSectionIds)
        : null,
    );
    setConfigs(keepCourseChoices ? (parsed.configs ?? {}) : {});
    setSetupDraft({
      ...defaultSetupDraft,
      ...parsed.setupDraft,
      preferredDays: orderDays(
        Array.isArray(parsed.setupDraft?.preferredDays)
          ? parsed.setupDraft.preferredDays
          : [],
      ),
      courseDefaults: savedDefaults,
      excludedCourseIds: keepCourseChoices
        ? stringList(parsed.setupDraft?.excludedCourseIds)
        : [],
    });
    return true;
  };

  // Restore immediately from this browser's copy, as before.
  useEffect(() => {
    const years = availableYearsKey === "" ? [] : availableYearsKey.split(",").map(Number);
    if (years.length === 0) return;
    const pendingYear = years.find((year) => yearStatesRef.current[year]?.kind === "unscheduled");
    const initialYear =
      runYearLevelRef.current !== null && years.includes(runYearLevelRef.current)
        ? runYearLevelRef.current
        : (pendingYear ?? years[0]);
    const savedDefaults = readSavedCourseDefaults(defaultsStorageKey);
    let restored = false;
    localSavedAtRef.current = 0;
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved) as SavedProgress;
        localSavedAtRef.current = Number(parsed.savedAt) || 0;
        // A run id is present only when this copy was adopted from the server copy.
        if (parsed.runId) savedRunIdRef.current = parsed.runId;
        const { step: s, yearLevel: y, activeSectionId: a, targetSectionIds: t, configs: c, setupDraft: d } = parsed;
        lastLocalJsonRef.current = JSON.stringify({ step: s, yearLevel: y, activeSectionId: a, targetSectionIds: t, configs: c, setupDraft: d });
        // Course choices belong to a generation run, so they are kept only alongside one.
        restored = applySavedProgress(parsed, years, savedDefaults, runYearLevelRef.current !== null || Boolean(parsed.runId));
      }
    } catch {
      restored = false;
    }

    if (!restored) {
      setYearLevel(initialYear);
      setStep(1);
      setActiveSectionId("");
      setTargetSectionIds(null);
      setConfigs({});
      setSetupDraft({ ...defaultSetupDraft, courseDefaults: savedDefaults });
    }
    setRestoredDraftKey(storageKey);
  }, [availableYearsKey, defaultsStorageKey, storageKey]);


  useEffect(() => {
    if (restoredDraftKey !== storageKey || serverSyncedKey === storageKey) return;
    if (serverDraftParams === null || !serverDraft.loaded) return;
    const server = serverDraft.loadFailed ? null : serverDraft.draft;
    const serverSavedAt = Number(server?.saved_at) || 0;
    if (server && onReloadFromLocal && !interactedRef.current && serverSavedAt > localSavedAtRef.current) {
      try {
        window.localStorage.setItem(storageKey, JSON.stringify({
          step: server.step as Step,
          yearLevel: server.year_level ?? undefined,
          activeSectionId: server.active_section_id ?? "",
          targetSectionIds: server.target_section_ids,
          configs: server.configs,
          setupDraft: server.setup_draft,
          savedAt: serverSavedAt,
          runId: server.run_id ?? undefined,
        } satisfies SavedProgress));
        if (server.course_defaults) {
          window.localStorage.setItem(defaultsStorageKey, JSON.stringify(server.course_defaults));
        }
        onReloadFromLocal();
        return;
      } catch {
        // Storage unavailable: keep the wizard as it is.
      }
    }
    setServerSyncedKey(storageKey);
  }, [defaultsStorageKey, onReloadFromLocal, restoredDraftKey, serverDraft.draft, serverDraft.loaded, serverDraft.loadFailed, serverDraftParams, serverSyncedKey, storageKey]);

  // Re-attach the generation run the user was reviewing (also from another device). This only
  // reads the stored run; it never starts a new generation.
  const resumedRunRef = useRef(false);
  useEffect(() => {
    if (resumedRunRef.current || !run.restored || restoredDraftKey !== storageKey) return;
    if (serverDraftParams !== null && serverSyncedKey !== storageKey) return;
    resumedRunRef.current = true;
    const runId = savedRunIdRef.current;
    const settle = () => { savedRunIdRef.current = null; };
    if (runId && run.status === "idle") void run.resume(runId).finally(settle);
    else settle();
  }, [restoredDraftKey, run, serverDraftParams, serverSyncedKey, storageKey]);

  const [yearSource, setYearSource] = useState<{ runYearLevel: number | null; availableYears: number[] } | null>(null);
  if (yearSource?.availableYears !== availableYears || yearSource.runYearLevel !== runYearLevel) {
    setYearSource({ availableYears, runYearLevel });
    if (runYearLevel !== null && availableYears.includes(runYearLevel)) {
      setYearLevel((current) => (current === runYearLevel ? current : runYearLevel));
    }
  }

  useEffect(() => {
    if (scopedSections.length === 0) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Restore and reconcile the section draft in the same effect batch.
    setActiveSectionId((current) =>
      scopedSections.some((section) => section.id === current)
        ? current
        : scopedSections[0].id,
    );
    setConfigs((current) => {
      const next = { ...current };
      for (const section of scopedSections) {
        const existing = next[section.id];
        next[section.id] = {
          courseIds: scopedCourses.map((course) => course.id),
          locked: existing?.locked ?? false,
          splitCourseIds:
            existing?.splitCourseIds?.filter((id) =>
              scopedCourses.some((course) => course.id === id),
            ) ?? [],
          gecSplitCourseIds:
            existing?.gecSplitCourseIds?.filter((id) =>
              scopedCourses.some((course) => course.id === id),
            ) ?? [],
          hybridSplitCourseIds:
            existing?.hybridSplitCourseIds?.filter((id) =>
              scopedCourses.some((course) => course.id === id),
            ) ?? [],
          gecSplitPatternsByCourseId: Object.fromEntries(
            scopedCourses.map((course) => [
              course.id,
              normalizeGecPattern(
                existing?.gecSplitPatternsByCourseId?.[course.id],
              ),
            ]),
          ),
          modesByCourseId: {
            ...Object.fromEntries(
              scopedCourses.map((course) => [
                course.id,
                isConfiguredFieldCourse(course) ? "field" : "automatic",
              ]),
            ),
            ...(existing?.modesByCourseId ?? {}),
          },
          preferredRoomsByCourseId: Object.fromEntries(
            Object.entries(existing?.preferredRoomsByCourseId ?? {}).filter(([id]) =>
              scopedCourses.some((course) => course.id === id),
            ),
          ),
          componentRequiredDaysByCourseId: Object.fromEntries(
            Object.entries(existing?.componentRequiredDaysByCourseId ?? {}).filter(
              ([id, days]) =>
                scopedCourses.some((course) => course.id === id) &&
                normalizeComponentRequiredDays(days) !== null,
            ),
          ),
        };
      }
      return next;
    });
  }, [scopedCourses, scopedSections]);

  useEffect(() => {
    if (!settings) return;

    const splitSettings = balancedSplitSettingsOf(settings);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Reconcile persisted choices after the server's scheduling policy arrives.
    setConfigs((current) => Object.fromEntries(Object.entries(current).map(([sectionId, config]) => [
      sectionId,
      {
        ...config,
        gecSplitCourseIds: config.gecSplitCourseIds.filter((courseId) =>
          isBalancedSplitSchedulingEligible(scopedCourses.find((item) => item.id === courseId), splitSettings),
        ),
      },
    ])));
  }, [scopedCourses, settings]);

  useEffect(() => {
    if (!settings) return;

    const fieldCodes = new Set(settings.field_course_codes ?? []);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Drop invalid saved pins together with their Integrated combinations.
    setConfigs((current) =>
      Object.fromEntries(
        Object.entries(current).map(([sectionId, config]) => {
          const splitCourseIds = config.splitCourseIds.filter((courseId) => {
            const course = scopedCourses.find((item) => item.id === courseId);
            return Boolean(
              course &&
                !forcedDaysByCourseId.has(Number(courseId)) &&
                hasLectureAndLaboratoryComponents(course, fieldCodes),
            );
          });
          return [
            sectionId,
            {
              ...config,
              splitCourseIds,
              // A pin never outlives its Integrated course in this section.
              componentRequiredDaysByCourseId: Object.fromEntries(
                Object.entries(config.componentRequiredDaysByCourseId ?? {}).filter(([courseId]) =>
                  splitCourseIds.includes(courseId),
                ),
              ),
            },
          ];
        }),
      ),
    );
  }, [forcedDaysByCourseId, scopedCourses, settings]);

  const settingsSectionId = scopedSections[0]?.id ?? "";
  const settingsCacheKey = settingsSectionId
    ? schedulingSettingsCacheKey(settingsSectionId)
    : null;

  const settingsToastRef = useRef(toast);
  useLayoutEffect(() => { settingsToastRef.current = toast; }, [toast]);

  useEffect(() => {
    if (settingsCacheKey === null || !settingsSectionId) return;

    let cancelled = false;
    const cached = getCachedData<SettingsResponse>(settingsCacheKey);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Publish the scoped cache before requesting fresh policy.
    if (cached) setSettings(initializeRunRules(cached));
    setLoadingSettings(!hasCachedData(settingsCacheKey));

    loadCachedData<SettingsResponse>(settingsCacheKey, async () => {
      const response = await api.get<SettingsResponse>("/scheduling-settings", {
        params: { section_id: settingsSectionId },
      });

      return response.data;
    })
      .then((data) => {
        if (!cancelled) setSettings(initializeRunRules(data));
      })
      .catch(() => {
        if (!cancelled && !cached) {
          settingsToastRef.current.error("Error", "Failed to load scheduling rules.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSettings(false);
      });

    return () => {
      cancelled = true;
    };
  }, [settingsCacheKey, settingsSectionId]);

  const roomsCacheKey = generatorRoomsCacheKey(departmentId ?? null);

  useEffect(() => {
    let cancelled = false;
    const cached = getCachedData<ApiRoomRecord[]>(roomsCacheKey);

    loadCachedData<ApiRoomRecord[]>(roomsCacheKey, async () => {
      const response = await api.get<ApiRoomRecord[]>("/rooms");

      return response.data ?? [];
    })
      .then((list) => {
        if (!cancelled) setRooms(list);
      })
      .catch(() => {
        if (!cancelled && !cached) setRooms([]);
      });

    return () => {
      cancelled = true;
    };
  }, [roomsCacheKey]);

  useEffect(() => {
    if (restoredDraftKey !== storageKey) return;
    const progressJson = JSON.stringify({ step, yearLevel, activeSectionId, targetSectionIds, configs, setupDraft });
    // Local mirror (opens instantly, offline fallback); the server copy follows the user across devices.
    // Unchanged progress keeps its stored time, so re-renders never make an old copy look new.
    let savedAt = localSavedAtRef.current || Date.now();
    if (lastLocalJsonRef.current !== progressJson) {
      // The wizard tidies restored progress on its own; that is not newer work and must not make
      // this copy outrank a newer server copy. Only the user's own changes, or any change once the
      // copies have been compared, get a new time.
      const newWork = serverDraftParams === null || serverSyncedKey === storageKey || interactedRef.current;
      savedAt = newWork ? Date.now() : localSavedAtRef.current;
      localSavedAtRef.current = savedAt;
      lastLocalJsonRef.current = progressJson;
      window.localStorage.setItem(
        storageKey,
        JSON.stringify({ step, yearLevel, activeSectionId, targetSectionIds, configs, setupDraft, savedAt }),
      );
    }
    if (serverSyncedKey !== storageKey) return;
    serverDraft.save({
      step,
      year_level: yearLevel || null,
      active_section_id: activeSectionId || null,
      target_section_ids: targetSectionIds,
      configs,
      setup_draft: setupDraft,
      course_defaults: setupDraft.courseDefaults,
      run_id: run.runId ?? savedRunIdRef.current,
      saved_at: savedAt,
    });
    // serverDraft.save is stable per load; the saved fields are listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSectionId, configs, restoredDraftKey, setupDraft, step, storageKey, targetSectionIds, yearLevel, run.runId, serverDraft.save, serverSyncedKey]);

  const [stepSource, setStepSource] = useState<{ status: typeof run.status; isActive: boolean } | null>(null);
  if (stepSource?.status !== run.status || stepSource.isActive !== run.isActive) {
    setStepSource({ status: run.status, isActive: run.isActive });
    if (run.status !== "idle") {
      setStepDirection("forward");
      setStep(run.isActive || runError !== null ? 3 : lastStep);
    }
  }

  useEffect(() => {
    if (step === lastStep && run.status === "completed") run.markReviewed();
  }, [run, step]);

  const updateConfig = (sectionId: string, change: Partial<SectionConfig>) =>
    setConfigs((current) => ({
      ...current,
      [sectionId]: {
        ...current[sectionId],
        ...change,
        locked: change.locked ?? false,
      },
    }));

  const saveRequiredDay = (courseId: string, day: string | null) => {
    setSettings((current) => {
      if (!current) return current;
      return {
        ...current,
        forced_day_rules: [
          ...(current.forced_day_rules ?? []).filter(
            (rule) => String(rule.course_id) !== courseId,
          ),
          ...(day ? [{ course_id: Number(courseId), day }] : []),
        ],
      };
    });
  };

  const saveConsecutiveDays = (
    courseId: string,
    courseRules: ConsecutiveDayRule[],
    requiredDay: string | null,
  ) => {
    setSettings((current) => {
      if (!current) return current;
      return {
        ...current,
        consecutive_day_rules: [
          ...(current.consecutive_day_rules ?? []).filter(
            (rule) => String(rule.course_id) !== courseId,
          ),
          ...courseRules,
        ],
        forced_day_rules: [
          ...(current.forced_day_rules ?? []).filter(
            (rule) => String(rule.course_id) !== courseId,
          ),
          ...(requiredDay ? [{ course_id: Number(courseId), day: requiredDay }] : []),
        ],
      };
    });
  };

  const saveFieldCourse = (courseCode: string, isField: boolean) => {
    const normalize = (code: string) => code.trim().replace(/\s+/g, " ").toUpperCase();
    setSettings((current) => {
      if (!current) return current;
      const codes = current.field_course_codes ?? [];
      return {
        ...current,
        field_course_codes: isField
          ? Array.from(new Set([...codes, courseCode]))
          : codes.filter((code) => normalize(code) !== normalize(courseCode)),
      };
    });
  };

  useEffect(() => {
    configureLabRoomType(settings?.lab_room_type);
  }, [settings]);


  const saveSundayClasses = async (enabled: boolean) => {
    if (!settingsSectionId || !settings) return;
    try {
      const response = await api.patch<SettingsResponse>(
        "/scheduling-settings",
        { sunday_classes_enabled: enabled },
        { params: { section_id: settingsSectionId } },
      );
      setSettings(
        keepRunRules(settings, { ...settings, ...response.data, sunday_classes_enabled: enabled }),
      );
      setCachedData(schedulingSettingsCacheKey(settingsSectionId), {
        ...response.data,
        sunday_classes_enabled: enabled,
      });
      // Days are picked by exclusion, so a day that just opened is in by
      // default and a day that just closed drops out.
      setSetupDraft((draft) => ({
        ...draft,
        preferredDays: preferredDaysAfterSundayChange(draft.preferredDays, enabled),
      }));
      run.clear();
    } catch (error) {
      toast.error(
        "Save failed",
        (error as { response?: { data?: { message?: string } } })?.response?.data?.message
          ?? "Unable to update Sunday classes.",
      );
    }
  };

  const generationScopePayload = (
    activeConfigs: Record<string, SectionConfig>,
    excludedIds: ReadonlySet<string> = excludedCourseIdSet,
  ) => {
    const configuredFieldCourseIds = scopedCourses
      .filter((course) =>
        !excludedIds.has(course.id) &&
        isConfiguredFieldCourse(
          course,
          new Set(settings?.field_course_codes ?? []),
        ),
      )
      .map((course) => Number(course.id));
    return {
      semester_id: Number(activeSemester?.id),
      department_id: departmentId,
      year_level: yearLevel,
      ...(targetSectionIds !== null
        ? { section_ids: targetSections.map((section) => Number(section.id)) }
        : {}),
      section_configs: targetSections.map((section) => {
        const config = activeConfigs[section.id];
        return {
          section_id: Number(section.id),
          curriculum_id: section.curriculumId ?? null,
          course_ids: Array.from(
            new Set([
              ...config.courseIds
                .filter((courseId) => !excludedIds.has(courseId))
                .map(Number),
              ...configuredFieldCourseIds,
            ]),
          ),
        };
      }),
    };
  };

  const generate = async (
    configsOverride?: Record<string, SectionConfig>,
    draftOverride?: SetupDraft,
    selectedAdjustments?: GenerationAdjustment[],
    scopeToken?: string,
  ) => {
    if (!activeSemester || departmentId === null) return;
    // One generation request at a time, even on a fast double click.
    if (startingGenerationRef.current || run.isActive) return;
    startingGenerationRef.current = true;
    try {
      await generateNow(configsOverride, draftOverride, selectedAdjustments, scopeToken);
    } finally {
      startingGenerationRef.current = false;
    }
  };

  const generateNow = async (
    configsOverride?: Record<string, SectionConfig>,
    draftOverride?: SetupDraft,
    selectedAdjustments?: GenerationAdjustment[],
    scopeToken?: string,
  ) => {
    if (!activeSemester || departmentId === null) return;
    const activeConfigs = configsOverride ?? configs;
    const activeDraft = draftOverride ?? setupDraft;
    setScopeChange(null);
    const hybridEligibleCourseIds = new Set(
      scopedCourses
        .filter((course) =>
          hasLectureAndLaboratoryComponents(course, new Set(settings?.field_course_codes ?? [])),
        )
        .map((course) => course.id),
    );
    try {
      const scopePayload = generationScopePayload(activeConfigs);
      const payload = {
        ...scopePayload,
        ...(scopeToken ? { scope_token: scopeToken } : {}),
        ...(selectedAdjustments?.length ? { selected_adjustments: selectedAdjustments } : {}),
        section_configs: scopePayload.section_configs.map((selection) => {
          const config = activeConfigs[String(selection.section_id)];
          return {
            ...selection,
            selected_split_session_course_ids: config.splitCourseIds
              .filter(
                (courseId) =>
                  hybridEligibleCourseIds.has(courseId) &&
                  !forcedDaysByCourseId.has(Number(courseId)),
              )
              .map(Number),
            selected_gec_course_ids: config.gecSplitCourseIds
              .filter(
                (courseId) =>
                  !forcedDaysByCourseId.has(Number(courseId)) &&
                  isBalancedSplitSchedulingEligible(
                    scopedCourses.find((item) => item.id === courseId),
                    balancedSplitSettingsOf(settings),
                  ),
              )
              .map(Number),
            hybrid_split_course_ids: (config.hybridSplitCourseIds ?? [])
              .filter((courseId) =>
                !forcedDaysByCourseId.has(Number(courseId)) &&
                config.gecSplitCourseIds.includes(courseId),
              )
              .map(Number),
            preferred_patterns: Object.fromEntries(
              config.gecSplitCourseIds
                .filter((id) => !forcedDaysByCourseId.has(Number(id)))
                .map(
                  (id) =>
                    [
                      id,
                      config.gecSplitPatternsByCourseId[id] ?? "auto",
                    ] as const,
                )
                .filter(([, pattern]) => pattern !== "auto")
                .map(([id, pattern]) => [Number(id), pattern]),
            ),
            delivery_modes_by_course_id: Object.fromEntries(
              Object.entries(config.modesByCourseId)
                .filter(
                  ([id, mode]) =>
                    mode !== "automatic" && !excludedCourseIdSet.has(id),
                )
                .map(([id, mode]) => [Number(id), mode]),
            ),
            preferred_rooms_by_course_id: Object.fromEntries(
              Object.entries(config.preferredRoomsByCourseId ?? {}).map(
                ([id, roomId]) => [Number(id), Number(roomId)],
              ),
            ),
            component_required_days_by_course_id: componentRequiredDaysPayload(
              config.componentRequiredDaysByCourseId,
              (courseId) =>
                !excludedCourseIdSet.has(courseId) &&
                config.splitCourseIds.includes(courseId) &&
                hybridEligibleCourseIds.has(courseId) &&
                !forcedDaysByCourseId.has(Number(courseId)),
            ),
            allowed_days:
              activeDraft.preferredDays.length > 0
                ? activeDraft.preferredDays
                : null,
            allow_friday_saturday_split:
              activeDraft.courseDefaults.allowFridaySaturdaySplit,
          };
        }),
        ...(settings
          ? {
              rule_overrides: {
                forced_day_rules: settings.forced_day_rules ?? [],
                consecutive_day_rules: settings.consecutive_day_rules ?? [],
                field_course_codes: settings.field_course_codes ?? [],
              },
            }
          : {}),
      };
      const scopeConflict = await run.start(payload, {
        yearLevel,
        sectionCount: scopeToken && generationScope?.token === scopeToken ? generationScope.sections_eligible : 0,
      });
      if (scopeConflict && scopeRequest !== null) {
        setScopeChange({ request: scopeRequest, message: scopeConflict.scopeChangedMessage });
        setScopeRevision((value) => value + 1);
      }
    } catch (error: unknown) {
      toast.error(
        "Generation Unsuccessful",
        error instanceof Error
          ? error.message
          : "The generation request could not be prepared.",
      );
    }
  };

  const saveCourseDefaults = (courseDefaults: CourseDefaults) => {
    try {
      window.localStorage.setItem(defaultsStorageKey, JSON.stringify(courseDefaults));
    } catch {
    }
  };

  const applyRecommendationAndRetry = async (
    recommendation: GenerationRecommendation,
  ) => {
    const runConfigs: Record<string, SectionConfig> = Object.fromEntries(
      targetSections.map((section) => [section.id, configs[section.id]]),
    );
    let sectionChanges: ReturnType<typeof applyAdjustments<SectionConfig>>;
    try {
      sectionChanges = applyAdjustments(runConfigs, recommendation.adjustments);
    } catch (error: unknown) {
      toast.error("Cannot Apply", error instanceof Error ? error.message : "Review the selected adjustments.");
      return;
    }
    const { configs: previewedConfigs, applied: appliedToSections } = sectionChanges;
    const nextConfigs = { ...configs, ...previewedConfigs };
    const { settings: yearLevelSettings, applied: appliedToYearLevel } =
      applyYearLevelAdjustments(
        {
          preferredDays: setupDraft.preferredDays,
          allowFridaySaturdaySplit: setupDraft.courseDefaults.allowFridaySaturdaySplit,
        },
        recommendation.adjustments,
      );
    const applied = [...appliedToSections, ...appliedToYearLevel];
    if (applied.length === 0) {
      toast.error(
        "Nothing to Apply",
        "That adjustment no longer changes the current configuration. Review the constraints instead.",
      );
      return;
    }

    setConfigs(nextConfigs);
    const nextDraft: SetupDraft = {
      ...setupDraft,
      preferredDays: yearLevelSettings.preferredDays,
      courseDefaults: {
        ...setupDraft.courseDefaults,
        allowFridaySaturdaySplit: yearLevelSettings.allowFridaySaturdaySplit,
      },
    };
    if (appliedToYearLevel.length > 0) {
      setSetupDraft(nextDraft);
      if (nextDraft.courseDefaults !== setupDraft.courseDefaults) {
        saveCourseDefaults(nextDraft.courseDefaults);
      }
    }
    toast.success(
      recommendation.id === APPLY_ALL_RECOMMENDATION_ID
        ? `Applied ${recommendation.title}`
        : `Applied to ${recommendationTarget(recommendation)}`,
      applied.map((adjustment) => describeAdjustment(adjustment)).join(" | "),
    );
    setStepDirection("forward");
    setStep(3);
    // Send the original configuration and explicit operations; the server owns application.
    void generate(configs, setupDraft, recommendation.adjustments, generationScope?.token);
  };

  const reviewConstraints = (sectionId: number | null) => {
    if (
      sectionId !== null &&
      scopedSections.some((section) => String(section.id) === String(sectionId))
    ) {
      setActiveSectionId(String(sectionId));
    }
    if (run.isActive) void run.cancel();
    else run.clear();
    goToStep(2);
  };

  const draftReviewRequest = (rows: ApiScheduleRecord[]) => ({
    semesterId: Number(activeSemester?.id),
    departmentId: Number(departmentId),
    sectionIds: targetSections.map((section) => Number(section.id)),
    rows,
    unplaced: unplacedCourses,
    preserveExisting: true,
    preferredDays:
      setupDraft.preferredDays.length > 0 ? setupDraft.preferredDays : null,
    componentRequiredDays: run.result?.component_required_days ?? null,
  });
  const reviewDraftRows = async (
    rows: ApiScheduleRecord[],
  ): Promise<DraftIssue[] | null> => {
    try {
      const issues = await fetchDraftReview(draftReviewRequest(rows));
      setReview({ rows, issues, error: null });
      return issues;
    } catch (error: unknown) {
      setReview({ rows, issues: null, error: draftReviewErrorMessage(error) });
      return null;
    }
  };

  const firstReviewDue =
    step === 4 &&
    needsReview &&
    draft?.result !== run.result &&
    review?.rows !== preview &&
    activeSemester !== null &&
    departmentId !== null;
  useEffect(() => {
    if (!firstReviewDue) return;
    let current = true;
    const rows = preview;
    fetchDraftReview(draftReviewRequest(rows)).then(
      (issues) => {
        if (current) setReview({ rows, issues, error: null });
      },
      (error: unknown) => {
        if (current) setReview({ rows, issues: null, error: draftReviewErrorMessage(error) });
      },
    );
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstReviewDue, preview]);

  const applyDraftFixes = async (options: DraftOption[]) => {
    if (!run.result || options.length === 0) return;
    const rows = applyDraftOptions(preview, options);
    setDraft({ result: run.result, rows });
    setReviewing(true);
    const issues = await reviewDraftRows(rows);
    setReviewing(false);
    if (issues === null) return;

    const applied = `Applied ${options.length} fix${options.length === 1 ? "" : "es"}.`;
    if (issues.length === 0) {
      toast.success("Conflicts Resolved", `${applied} Every course is placed and no conflicts remain.`);
    } else {
      toast.info(
        "Timetable Checked",
        `${applied} ${issues.length} course${issues.length === 1 ? " still needs" : "s still need"} attention.`,
      );
    }
  };

  const remainingUnplaced = stillUnplaced(unplacedCourses, preview);
  const conflictCount = (draftIssues ?? []).filter((issue) => issue.kind === "conflict").length;
  const saveBlockedReason = !needsReview
    ? null
    : draftIssues === null
      ? currentReview?.error
        ? "The timetable could not be checked. Check again before saving."
        : "Checking the timetable..."
      : conflictCount > 0
        ? `Resolve ${conflictCount} conflicting course${conflictCount === 1 ? "" : "s"} before saving.`
        : null;

  const apply = async () => {
    // One save at a time, even on a fast double click.
    if (applyingRef.current) return;
    applyingRef.current = true;
    try {
      await applyNow();
    } finally {
      applyingRef.current = false;
    }
  };

  const applyNow = async () => {
    if (remainingUnplaced.length > 0) {
      const count = remainingUnplaced.length;
      const confirmed = await confirm({
        appearance: "workflow",
        title: `Save Without ${count} Course${count === 1 ? "" : "s"}`,
        message: `${count} course${count === 1 ? " is" : "s are"} not placed (${remainingUnplaced
          .slice(0, 4)
          .map((course) => `${course.section_name} ${course.course_code}`)
          .join(", ")}${count > 4 ? ", ..." : ""}). You can place the remaining courses in the Schedule Builder.`,
        eyebrow: "Incomplete Timetable",
        confirmLabel: "Save Anyway",
        variant: "maroon",
      });
      if (!confirmed) return;
    }

    setApplying(true);
    onSavingChange?.(true);
    try {
      const operations = preview.map((r) => ({
        semester_id: Number(r.semester_id),
        section_id: Number(r.section_id),
        curriculum_id: run.result?.section_curricula?.[String(r.section_id)]
          ?? targetSections.find((section) => Number(section.id) === Number(r.section_id))?.curriculumId,
        course_id: Number(r.course_id ?? r.subject_id),
        faculty_id: r.faculty_id ? Number(r.faculty_id) : null,
        room_id: r.mode === "online" ? null : Number(r.room_id) || null,
        department_id: Number(r.department_id),
        day: r.day,
        start_time: r.start_time.slice(0, 5),
        end_time: r.end_time.slice(0, 5),
        mode: r.mode ?? "on-site",
        is_hybrid: Boolean(r.is_hybrid),
        preferred_pattern: r.preferred_pattern ?? null,
        split_group_id: r.split_group_id ?? null,
        meeting_type: r.meeting_type ?? null,
        meeting_index: r.meeting_index ?? null,
        status: "draft",
      }));
      const response = await withProBonoConfirmation(confirm, (confirmation) => api.post<{ schedules?: ApiScheduleRecord[] }>(
        "/schedules/batch",
        {
          operations,
          preserve_existing: true,
          expected_active_semester_id: activeSemester ? Number(activeSemester.id) : undefined,
          ...componentRequiredDaysContext(run.result?.component_required_days),
          ...confirmation,
        },
      ));
      if (!response) return;
      onClose();
      window.localStorage.removeItem(storageKey);
      // The timetable is saved: the stored progress is finished with.
      void serverDraft.clear();
      run.clear();
      toast.success("Generation Complete", "The new classes were saved as draft schedules.");
      try {
        await onAccepted(response.data.schedules ?? preview);
      } catch {
        toast.error(
          "Refresh Needed",
          "The timetable was saved, but the local timetable could not refresh automatically.",
        );
      }
    } catch (error: unknown) {
      const apiError = error as {
        message?: string;
        response?: {
          status?: number;
          data?: {
            message?: string;
            errors?: Record<string, string[]>;
            violations?: ApiViolation[];
          };
        };
      };
      const violations = Array.isArray(apiError.response?.data?.violations)
        ? apiError.response.data.violations
        : [];
      const messages = violations.map((violation) => violation.message)
        .filter((message): message is string => Boolean(message));
      const summary = [...new Set(messages)]
        .slice(0, 3)
        .join(" | ");
      const validationSummary = Object.values(
        apiError.response?.data?.errors ?? {},
      )
        .flat()
        .slice(0, 3)
        .join(" | ");
      if (apiError.response?.status === 409) {
        void onSectionsChanged?.();
        run.clear();
        goToStep(3);
      }

      toast.error(
        violations.length > 0 ? "Schedule Conflict" : "Save Failed",
        summary ||
          validationSummary ||
          apiError.response?.data?.message ||
          apiError.message ||
          `Unable to save timetable${apiError.response?.status ? ` (HTTP ${apiError.response.status})` : ""}.`,
      );
    } finally {
      setApplying(false);
      onSavingChange?.(false);
    }
  };

  const roomCodeByOptionId = new Map(
    (settings?.preferred_room_options ?? []).map((room) => [String(room.id), room.room_code]),
  );
  const reviewCourseRows = includedCourses.map((course) => {
    const preferredRoomId = targetSections
      .map((section) => configs[section.id]?.preferredRoomsByCourseId?.[course.id])
      .find(Boolean);
    const integratedOnSite = targetSections.some(
      (section) => configs[section.id]?.modesByCourseId?.[course.id] === "on-site",
    );
    const oneMeeting = forcedDaysByCourseId.has(Number(course.id));
    const integrated =
      !oneMeeting &&
      targetSections.length > 0 &&
      targetSections.every((section) =>
        (configs[section.id]?.splitCourseIds ?? []).includes(course.id),
      );
    const split =
      !oneMeeting &&
      targetSections.length > 0 &&
      targetSections.every((section) =>
        (configs[section.id]?.gecSplitCourseIds ?? []).includes(course.id),
      );
    // Same reading as the Setup step's Delivery Mode: an explicit Online wins,
    // Integrated without an On-site override and a hybrid Split are Hybrid,
    // everything else meets On-site.
    const online = targetSections.some(
      (section) => configs[section.id]?.modesByCourseId?.[course.id] === "online",
    );
    const hybridSplit =
      split &&
      targetSections.some((section) =>
        (configs[section.id]?.hybridSplitCourseIds ?? []).includes(course.id),
      );
    const delivery: ReviewCourseRow["delivery"] = online
      ? "online"
      : (integrated && !integratedOnSite) || hybridSplit
        ? "hybrid"
        : "onsite";

    return {
      course,
      hybrid: integrated,
      integratedOnSite,
      delivery,
      field: targetSections.length > 0 && targetSections.every(
        (section) => configs[section.id]?.modesByCourseId?.[course.id] === "field",
      ),
      split,
      preferredRoom: preferredRoomId ? roomCodeByOptionId.get(preferredRoomId) ?? null : null,
      componentDays: componentDaysSummary(
        targetSections
          .filter((section) => (configs[section.id]?.splitCourseIds ?? []).includes(course.id))
          .map((section) => ({
            name: section.name,
            label: formatComponentRequiredDays(
              configs[section.id]?.componentRequiredDaysByCourseId?.[course.id],
            ),
          })),
        targetSections.length,
      ),
    };
  });

  const targetBlockedReason = targetSections.length === 0 ? "Pick at least one section to generate." : null;
  const scopePrerequisiteBlock = (!activeSemester ? "Select an active semester before generating." : null)
    ?? targetBlockedReason
    ?? (!curriculumReady ? "Assign a curriculum to every section of this year level before generating." : null)
    ?? (scopedCourses.length === 0 ? "This curriculum has no courses for the selected year level and semester." : null);
  const selectionBlock = includedCourses.length === 0 ? "Include at least one course in Setup Courses." : null;
  // Setup checks coverage for the whole course list, including courses the user unchecked.
  const scopeRequest = departmentId !== null && scopePrerequisiteBlock === null &&
    (step === 2 || selectionBlock === null) && targetSections.every((section) => configs[section.id])
    ? JSON.stringify(generationScopePayload(configs, step === 2 ? new Set<string>() : excludedCourseIdSet))
    : null;
  const [scopePreview, setScopePreview] = useState<{ key: string; schedules: ScheduleItem[]; scope?: GenerationScope; error?: string } | null>(null);
  const [scopeRevision, setScopeRevision] = useState(0);
  const [scopeChange, setScopeChange] = useState<{ request: string; message: string } | null>(null);
  // The timetable can be showing one section while generation covers the whole year level.
  const timetableRevision = useLiveRevision(["schedules", "approvals"]);
  const scopeKey = scopeRequest === null ? null : `${scopeRevision}:${timetableRevision}:${scopeRequest}`;
  const currentScope = scopePreview?.key === scopeKey && scopePreview.schedules === existingSchedules ? scopePreview : null;
  const generationScope = currentScope?.scope;
  useEffect(() => {
    if ((step !== 2 && step !== 3) || run.isActive || scopeRequest === null || scopeKey === null) return;
    const controller = new AbortController();
    let loadingTimer: number | undefined;
    // Give the Setup Courses animation one cycle while the request runs.
    const minimumLoadingTime = step === 2
      ? new Promise<void>((resolve) => { loadingTimer = window.setTimeout(resolve, setupScopeLoadingMs); })
      : Promise.resolve();

    Promise.all([
      api.post<{ generation_scope: GenerationScope }>(
        "/schedule-recommendations/year-level-preview/scope",
        JSON.parse(scopeRequest),
        { signal: controller.signal },
      ),
      minimumLoadingTime,
    ]).then(([{ data }]) => {
      if (!controller.signal.aborted) setScopePreview({ key: scopeKey, schedules: existingSchedules, scope: data.generation_scope });
    }).catch((error: { response?: { data?: { message?: string } } }) => {
      window.clearTimeout(loadingTimer);
      if (!controller.signal.aborted) {
        setScopePreview({ key: scopeKey, schedules: existingSchedules, error: error.response?.data?.message ?? "Could not check plotted courses." });
      }
    });
    return () => {
      controller.abort();
      window.clearTimeout(loadingTimer);
    };
  }, [scopeKey, scopeRequest, step, run.isActive, existingSchedules]);

  const { setupCourses, plottedSections, hasLockedCourses } = useMemo(() => {
    if (step !== 2 || !generationScope) return { setupCourses: [], plottedSections: [], hasLockedCourses: false };

    const eligibleCourseIds = new Set(generationScope.sections.flatMap((section) => section.eligible_course_ids));
    return {
      setupCourses: scopedCourses.filter((course) => eligibleCourseIds.has(Number(course.id))),
      plottedSections: generationScope.sections.filter((section) => section.existing_course_ids.length > 0),
      hasLockedCourses: generationScope.sections.some((section) => section.locked_course_ids.length > 0),
    };
  }, [generationScope, scopedCourses, step]);
  const scopedCoursesById = useMemo(() => new Map(scopedCourses.map((course) => [Number(course.id), course])), [scopedCourses]);
  const checkingPlottedCourses = scopePrerequisiteBlock === null && !currentScope?.error && !generationScope;
  const setupListStatus = scopePrerequisiteBlock
    ?? currentScope?.error
    ?? (checkingPlottedCourses ? "Checking plotted courses..." : null);
  const canContinue = step === 1
    ? targetSections.length > 0 && scopedCourses.length > 0 && curriculumReady
    : setupListStatus === null && setupCourses.some((course) => !excludedCourseIdSet.has(course.id));

  const generationBlockedReason = scopePrerequisiteBlock
    ?? selectionBlock
    ?? currentScope?.error
    ?? (generationScope === undefined ? "Checking plotted courses..."
      : generationScope.sections_eligible > 0 ? null
        : generationScope.courses_remaining > 0
          ? "The remaining courses are in sections locked for timetable changes."
          : "All selected courses already have plotted schedules.");

  useWorkflowGuide({
    id: "schedule-generator",
    variant: `stage-${step}:${run.status}:${failure ? "blocked" : needsReview ? "partial" : preview.length > 0 ? "preview" : "empty"}`,
    isReady: !loadingSettings && (restoredDraftKey === storageKey || availableYears.length === 0),
    steps: () => generatorGuideSteps({
      stage: step,
      runStatus: run.status,
      hasFailure: failure !== null,
      partial: needsReview,
      hasPreview: preview.length > 0,
      settingsUnavailable: settingsCacheKey !== null && settings === null && !loadingSettings,
      generationBlockedReason: !activeSemester ? "Select an active semester before generating a timetable." : generationBlockedReason,
      saveBlockedReason,
    }),
    mission: "Generate a Schedule",
  });

  const pendingSectionCount = generating ? run.meta?.sectionCount || undefined : generationScope?.sections_eligible;
  const headerSectionCount = step === 4 && run.result ? generatedSections.size : step === 3 ? pendingSectionCount : undefined;

  return (
    <div
      // Any real input means the user is working here; a newer server copy then no longer replaces the form.
      onPointerDownCapture={() => { interactedRef.current = true; }}
      onKeyDownCapture={() => { interactedRef.current = true; }}
      // Fills the frame's height on full-height steps and shrinks to its content on short ones (see .workflow-modal[data-fit]).
      // Form steps cap the frame narrower than the table steps (see .workflow-modal:has([data-step-size])).
      data-step-size={step === 1 || step === 3 ? "compact" : "wide"}
      className="scheduler-generator-workspace flex min-h-0 w-full min-w-0 flex-auto flex-col overflow-hidden bg-white"
    >
      <header className="workflow-header scheduler-dialog-header scheduler-brand-header">
        {departmentLogoUrl ? (
          <img src={departmentLogoUrl} alt="" className="scheduler-generator-logo shrink-0 rounded-full object-contain" />
        ) : (
          <span className="scheduler-dialog-icon"><Sparkles className="h-6 w-6" /></span>
        )}
        <div className="min-w-0 flex-1">
          <p className="scheduler-dialog-eyebrow">Schedule builder</p>
          <h2 id="schedule-generator-title" className="scheduler-dialog-title">Generate Schedule</h2>
          <p id="schedule-generator-description" className="scheduler-dialog-description">
            {formatSemester(activeSemester)} &middot; {yearLabel(yearLevel, scopedSections)}
            {headerSectionCount !== undefined && (
              <> &middot; {headerSectionCount} section{headerSectionCount === 1 ? "" : "s"} {step === 4 ? "with new classes" : "ready to generate"}</>
            )}
          </p>
        </div>
        <div className="workflow-header-actions">
        {serverDraftParams && (
          <AutoSaveIndicator
            state={serverDraft.saveState}
            loading={!serverDraft.loaded}
            loadFailed={serverDraft.loadFailed}
            onRetry={serverDraft.retry}
          />
        )}
        <HelpButton
          title={wizardSteps[step - 1].title}
          text={helpText[step]}
        />
        <button
          type="button"
          onClick={() => {
            announceJoyrideStart("generator-reference-help");
            setGuideOpen(true);
          }}
          aria-label="Open the Generation Guide"
          title="Generation Guide: what each setting means"
          className="scheduler-dialog-close"
        >
          <BookOpen className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() =>
            window.dispatchEvent(
              new CustomEvent("restart-workflow-guide:schedule-generator"),
            )
          }
          aria-label="Open help for this generator stage"
          title="Help for this generator stage"
          className="scheduler-dialog-close"
        >
          <Compass className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => !applying && onClose()}
          disabled={applying}
          aria-label="Close schedule generator"
          className="scheduler-dialog-close"
        >
          <X className="h-5 w-5" />
        </button>
        </div>
      </header>

      <WizardProgressStepper
        id="generator-progress"
        currentStep={step}
        steps={wizardSteps}
        ariaLabel="Schedule generator steps"
      />

      <main className="workflow-body overflow-y-auto">
        <div id="generator-workspace" className="mx-auto flex min-h-0 w-full flex-1 flex-col gap-3">
          {failure && (
            <RecommendedAdjustmentPanel
              failure={failure}
              busy={generating}
              onApplyAndRetry={(recommendation) => void applyRecommendationAndRetry(recommendation)}
              onReviewConstraints={reviewConstraints}
              onCancel={() => (run.isActive ? void run.cancel() : run.clear())}
              onRetry={() => {
                setStepDirection("forward");
                setStep(3);
                void generate();
              }}
            />
          )}
          <div
            key={step}
            id="generator-step-panel"
            className={`flex min-h-0 flex-1 flex-col ${
              stepDirection === "back"
                ? "motion-safe:animate-stepInLeft"
                : "motion-safe:animate-stepInRight"
            }`}
          >
            {step === 1 && (
              <ConfigurationStep
                activeSemester={activeSemester}
                years={availableYears}
                yearLevel={yearLevel}
                onYearChange={(value) => {
                  setYearLevel(value);
                  setTargetSectionIds(null);
                  run.clear();
                }}
                targetSectionIds={targetSectionIds}
                scheduledSectionIds={scheduledSectionIds}
                lockedSectionIds={lockedSectionIds}
                onTargetSectionIdsChange={(ids) => {
                  setTargetSectionIds(ids);
                  run.clear();
                }}
                targetBlockedReason={targetBlockedReason}
                departmentId={departmentId ?? null}
                sections={scopedSections}
                allSections={availableSections}
                courses={scopedCourses}
                onCurriculumApplied={handleCurriculumApplied}
                yearStates={yearStates}
                yearChangeDisabled={generating}
                actionsDisabled={generating}
                preferredDays={setupDraft.preferredDays}
                onPreferredDaysChange={(preferredDays) => {
                  setSetupDraft((draft) => ({ ...draft, preferredDays }));
                  run.clear();
                }}
                requiredDayRules={settings?.forced_day_rules ?? []}
                sundayClassesEnabled={settings ? Boolean(settings.sunday_classes_enabled) : null}
                canManageSundayClasses={Boolean(settings?.can_manage_sunday_classes)}
                sundayClassCount={settings?.sunday_class_count ?? 0}
                onSundayClassesChange={saveSundayClasses}
                allowFridaySaturdaySplit={setupDraft.courseDefaults.allowFridaySaturdaySplit}
                onAllowFridaySaturdaySplitChange={(allowFridaySaturdaySplit) => {
                  const courseDefaults = { ...setupDraft.courseDefaults, allowFridaySaturdaySplit };
                  setSetupDraft((current) => ({ ...current, courseDefaults }));
                  saveCourseDefaults(courseDefaults);
                  run.clear();
                }}
              />
            )}

            {step === 2 && checkingPlottedCourses && (
              <SchedulingStatusPanel>
                <WicarsSchedulingAssistant pose="checking" />
                <h2 className="mt-3 text-xl font-bold leading-tight text-text">{setupListStatus}</h2>
              </SchedulingStatusPanel>
            )}

            {step === 2 && !checkingPlottedCourses && setupListStatus !== null && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-700">
                <p role={currentScope?.error ? "alert" : "status"} className="font-semibold">{setupListStatus}</p>
                {currentScope?.error && (
                  <button type="button" className="scheduler-dialog-button" onClick={() => setScopeRevision((value) => value + 1)}>
                    Retry plotted course check
                  </button>
                )}
              </div>
            )}

            {step === 2 && setupListStatus === null && hasLockedCourses && (
              <p role="status" className="shrink-0 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                {setupCourses.length === 0
                  ? "The remaining courses are in sections locked for timetable changes."
                  : "Generation skips courses that still need a schedule in locked sections."}
              </p>
            )}

            {step === 2 && setupListStatus === null && plottedSections.length > 0 && (
              <section aria-label="Already plotted courses" className="mb-3 shrink-0 rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-700">
                <h2 className="font-semibold">Already plotted courses</h2>
                <p className="mt-0.5 text-slate-600">
                  {generationScope?.courses_remaining === 0
                    ? "All courses are already plotted in every selected section and are excluded from generation."
                    : "Generation skips these courses in the sections shown."}
                </p>
                <ul className="mt-2 max-h-40 divide-y divide-slate-100 overflow-y-auto">
                  {plottedSections.map((section) => (
                    <li key={section.section_id} className="grid items-center gap-1 py-1.5 sm:grid-cols-[8rem_minmax(0,1fr)]">
                      <strong>{section.section_name}</strong>
                      <div className="flex flex-wrap gap-1.5">
                        {section.existing_course_ids.map((id) => {
                          const course = scopedCoursesById.get(id);
                          return <PlottedCourseBadge key={id} code={course?.code ?? id} category={course?.category} />;
                        })}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {step === 2 && setupListStatus === null && setupCourses.length > 0 && (
              <SetupCoursesStep
                courses={setupCourses}
                sections={targetSections}
                configs={configs}
                onConfigChange={updateConfig}
                settings={settings}
                preferredDays={setupDraft.preferredDays}
                onRequiredDayChange={saveRequiredDay}
                onConsecutiveDaysChange={saveConsecutiveDays}
                onFieldCourseChange={saveFieldCourse}
                excludedCourseIds={setupDraft.excludedCourseIds}
                onExcludedChange={(excludedCourseIds) =>
                  setSetupDraft((current) => ({
                    ...current,
                    excludedCourseIds: scopedCourses
                      .map((course) => course.id)
                      .filter((id) => excludedCourseIds.includes(id)),
                  }))
                }
                actionsDisabled={generating || loadingSettings}
              />
            )}

            {step === 3 && runError && (
              <p role="alert" className="shrink-0 rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
                {runError}
              </p>
            )}

            {step === 3 && !generating && scopeChange?.request === scopeRequest && (
              <p role="status" className="shrink-0 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                {scopeChange.message}
              </p>
            )}

            {step === 3 && (
              <ReviewGenerateStep
                activeSemester={activeSemester}
                yearLevel={yearLevel}
                sections={targetSections}
                courseRows={reviewCourseRows}
                preferredDays={setupDraft.preferredDays}
                forcedDayRules={settings?.forced_day_rules ?? []}
                consecutiveDayRules={settings?.consecutive_day_rules ?? []}
                fieldCourseCodes={settings?.field_course_codes ?? []}
                activeRules={activeRules}
                generating={generating}
                blockedReason={generationBlockedReason}
                yearState={targetState}
                generationScope={generationScope}
                onRetryScope={currentScope?.error ? () => setScopeRevision((value) => value + 1) : undefined}
              />
            )}

            {step === 4 && run.result?.status === "nothing_to_generate" && (
              <p role="status" className="rounded-lg bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700">
                {run.result.message ?? "All selected courses already have plotted schedules."}
              </p>
            )}
            {step === 4 && run.result && run.result.status !== "nothing_to_generate" && (
              <ScheduleSummaryStep
                preview={preview}
                generatedSections={generatedSections}
                courses={scopedCourses}
                roomCodeById={roomCodeById}
                changes={generationChanges}
                recommendations={generationRecommendations}
                onApplyRecommendation={applyRecommendationAndRetry}
                applying={generating || applying}
                unplacedCount={needsReview ? remainingUnplaced.length : 0}
                attentionKeys={
                  new Set((draftIssues ?? []).map((issue) => issue.key))
                }
                attention={
                  needsReview ? (
                    <DraftIssuesPanel
                      issues={draftIssues}
                      reviewing={reviewing}
                      openOnIssues={run.hasUnreviewedResult}
                      message={run.result?.generation_metrics?.search_limit_reached
                        ? "The search reached its limit. Review the unplaced courses below or adjust the generation settings and try again."
                        : run.result?.message ?? null}
                      error={currentReview?.error ?? null}
                      onApply={(options) => void applyDraftFixes(options)}
                      onRetry={() => {
                        setReviewing(true);
                        void reviewDraftRows(preview).finally(() => setReviewing(false));
                      }}
                    />
                  ) : null
                }
              />
            )}
          </div>
        </div>
      </main>

      <footer className="workflow-footer">
        <p
          className="workflow-footer-help"
          data-tone={
            !generating &&
            ((step === 3 && generationBlockedReason) || (step === 4 && saveBlockedReason))
              ? "error"
              : undefined
          }
        >
          {generating
            ? "Closing keeps this job running. Cancel clears it here and requests the worker to stop at its next checkpoint. No timetable is saved by generation."
            : step === 3 && generationBlockedReason
              ? generationBlockedReason
              : step === 4 && saveBlockedReason
                ? saveBlockedReason
                : helpText[step]}
        </p>
        <div className="workflow-footer-buttons">
          {generating ? (
            <button
              id="generator-cancel"
              type="button"
              onClick={() => void run.cancel()}
              data-variant="cancel"
              className="scheduler-dialog-button"
            >
              <X className="h-4 w-4" /> Cancel
            </button>
          ) : (
            <button
              type="button"
              disabled={step === 1 || applying}
              onClick={() => goToStep((step - 1) as Step)}
              className="scheduler-dialog-button"
            >
              <ArrowLeft className="h-4 w-4" /> Back
            </button>
          )}
          {step < 3 && (
            <button
              id="generator-continue"
              type="button"
              disabled={!canContinue}
              onClick={() => goToStep((step + 1) as Step)}
              data-variant="primary" className="scheduler-dialog-button"
            >
              Continue <ArrowRight className="h-4 w-4" />
            </button>
          )}
          {step === 3 && (
            <button
              id="generator-generate"
              type="button"
              onClick={() => void generate(undefined, undefined, undefined, generationScope?.token)}
              disabled={generating || generationBlockedReason !== null}
              data-variant="primary" className="scheduler-dialog-button"
            >
              {generating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Generating schedule...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  Generate
                </>
              )}
            </button>
          )}
          {step === 4 && (
            <>
              <button
                type="button"
                onClick={() => { run.clear(); goToStep(3); }}
                disabled={generating || applying}
                className="scheduler-dialog-button"
              >
                <RefreshCw className="h-4 w-4" /> Generate again
              </button>
              <button
                id="generator-save"
                type="button"
                onClick={apply}
                disabled={applying || generating || preview.length === 0 || saveBlockedReason !== null}
                title={saveBlockedReason ?? undefined}
                data-variant="primary" className="scheduler-dialog-button"
              >
                {applying ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Saving...
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4" /> Save &amp; View Timetable
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </footer>

      {guideOpen && (
        <GenerationGuide
          initialChapterId={GUIDE_CHAPTER_FOR_STEP[step]}
          onClose={() => setGuideOpen(false)}
        />
      )}
    </div>
  );
}

const helpText: Record<Step, string> = {
  1: "Check the year level, sections, curriculum, and Preferred Days. Apply curriculum and Sunday classes save separately from the timetable.",
  2: "Review course delivery and Configure options. Department rule changes can save immediately; course defaults stay in this browser.",
  3: "Review the selections before queuing a generation job. Generate produces a preview; Save writes the timetable drafts.",
  4: "Review the result before adding the new classes to the timetable.",
};

function HelpButton({
  title,
  text,
}: {
  title: string;
  text: string;
}) {
  const [open, setOpen] = useState(false);
  const helpId = useId();
  return (
    <span className="inline-flex">
      <button
        type="button"
        onClick={() => {
          if (!open) announceJoyrideStart("generator-reference-help");
          setOpen((value) => !value);
        }}
        className="scheduler-dialog-close"
        aria-label={`Help: ${title}`}
        aria-expanded={open}
        aria-controls={open ? helpId : undefined}
      >
        <HelpCircle className="h-4 w-4" />
      </button>
      {open && (
        <span id={helpId} className="absolute right-3 top-full z-30 mt-2 w-72 max-w-[calc(100%-1.5rem)] rounded-lg border border-slate-200 bg-white p-3 text-xs font-medium leading-relaxed text-slate-600 shadow-xl sm:right-5">
          {text}
        </span>
      )}
    </span>
  );
}
