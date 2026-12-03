import { createContext, useCallback, useContext, useId, useMemo, useState } from "react";
import {
  AlertCircle,
  BookMarked,
  BookOpen,
  CalendarDays,
  Check,
  Clock3,
  DoorOpen,
  FlaskConical,
  Layers,
  ListOrdered,
  MapPin,
  Minus,
  Settings2,
} from "lucide-react";
import type { Course, Section } from "../types";
import {
  isBalancedSplitSchedulingEligible,
  hasLectureAndLaboratoryComponents,
  isConfiguredFieldCourse,
  isFieldSchedulingEligible,
  isHybridSplitEligible,
  isHybridSchedulingEligible,
  isOnlineSplitEligible,
} from "../schedulingConfigurationEligibility";
import type { SchedulingRoomSettings } from "../courseSlotPlan";
import type { CellContext, ColumnDef } from "@tanstack/react-table";
import DataTable from "../../../../components/ui/DataTable";
import { useDataTable } from "../../../../components/ui/useDataTable";
import ConfigureClassSidebar from "./ConfigureClassSidebar";
import { getForcedDayConcentration } from "./forcedDayConcentration";
import { deliveryModeTones } from "./deliveryModeTones";
import type {
  ClassConfiguration,
  ComponentRequiredDays,
  ConsecutiveDayRule,
  CourseClassConfig,
  DeliveryMode,
  PreferredRoomOption,
} from "./courseClassConfig";
import {
  asRegularClass,
  formatComponentRequiredDays,
  normalizeComponentRequiredDays,
  consecutiveRulesForCourse,
  consecutiveSummary,
  isConsecutive,
  DEFAULT_CONSECUTIVE_DAYS,
  durationLabel,
  durationShape,
  formatHours,
  inferInitialCourseClassConfig,
  isIntegratedShape,
  meetingParts,
  sameConsecutiveRules,
  syncCourseConfigToSectionConfigs,
} from "./courseClassConfig";
import SearchInput from "../../../../components/ui/SearchInput";

export type CourseSetupConfig = {
  courseIds: string[];
  splitCourseIds: string[];
  gecSplitCourseIds: string[];
  hybridSplitCourseIds?: string[];
  modesByCourseId?: Record<string, "automatic" | "on-site" | "online" | "field">;
  preferredRoomsByCourseId?: Record<string, string>;
  /** Run-scoped Lecture/Laboratory Required Days of Integrated courses. */
  componentRequiredDaysByCourseId?: Record<string, ComponentRequiredDays>;
};

export type RequiredDayRule = { course_id: number; day: string };

export type SetupCoursesSettings = SchedulingRoomSettings & {
  field_course_codes?: string[];
  gec_split_schedule_override_enabled?: boolean;
  major_lecture_split_schedule_override_enabled?: boolean;
  lecture_lab_schedule_override_enabled?: boolean;
  forced_day_rules?: RequiredDayRule[];
  consecutive_day_rules?: ConsecutiveDayRule[];
  preferred_room_options?: PreferredRoomOption[];
  sunday_classes_enabled?: boolean;
};

type SetupCourseTableRow = {
  course: Course;
  included: boolean;
  isField: boolean;
  config: CourseClassConfig;
  eligibility: {
    regular: boolean;
    split: boolean;
    integrated: boolean;
  };
};

const deliveryModeLabels: Record<DeliveryMode, string> = {
  onsite: "On-Site",
  hybrid: "Hybrid",
  online: "Online",
};

const DeliveryModeContext = createContext<{
  actionsDisabled: boolean;
  fieldCourseCodes: Set<string>;
  hybridEnabled: boolean;
  onChange: (course: Course, mode: DeliveryMode) => void;
} | null>(null);

// A stable cell renderer keeps focus on the radio when a selection updates the table.
function DeliveryModeCell({ row }: CellContext<SetupCourseTableRow, unknown>) {
  const { course, config, included } = row.original;
  const controls = useContext(DeliveryModeContext);
  const name = useId();
  if (!controls) throw new Error("DeliveryModeCell requires DeliveryModeContext");

  if (config.component === "field" && !isFieldSchedulingEligible(course)) {
    return <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-bold text-amber-800">Field</span>;
  }

  const { actionsDisabled, fieldCourseCodes, hybridEnabled, onChange } = controls;
  const modes: DeliveryMode[] = ["onsite"];
  if (config.configuration === "split") {
    if (isHybridSplitEligible(course)) modes.push("hybrid");
    if (isOnlineSplitEligible(course, fieldCourseCodes)) modes.push("online");
  } else if (config.configuration === "integrated") {
    if (isHybridSchedulingEligible(course, hybridEnabled, fieldCourseCodes)) modes.push("hybrid");
  } else if (!hasLectureAndLaboratoryComponents(course, fieldCourseCodes)) {
    modes.push("online");
  }

  const selected = modes.includes(config.delivery) ? config.delivery : "onsite";
  const disabled = actionsDisabled || !included;
  return (
    <div
      role="radiogroup"
      aria-label={`Delivery mode for ${course.code}`}
      className="inline-flex items-center divide-x divide-slate-300 align-middle"
    >
      {modes.map((mode) => (
        <label
          key={mode}
          className={`inline-flex min-h-6 items-center gap-1 whitespace-nowrap px-1.5 text-[11px] font-bold first:rounded-l last:rounded-r ${deliveryModeTones[mode]} ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
        >
          <input
            type="radio"
            name={name}
            value={mode}
            checked={selected === mode}
            disabled={disabled}
            onChange={() => onChange(course, mode)}
            className="h-3.5 w-3.5 shrink-0 accent-current focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          />
          {deliveryModeLabels[mode]}
        </label>
      ))}
    </div>
  );
}

const courseIcon = (course: Course, isField: boolean) => {
  if (isField) return MapPin;
  if (Number(course.labHours ?? 0) > 0) return FlaskConical;
  return course.category === "minor" ? BookMarked : BookOpen;
};

export default function SetupCoursesStep({
  courses,
  sections,
  configs,
  onConfigChange,
  settings,
  preferredDays = [],
  onRequiredDayChange,
  onConsecutiveDaysChange,
  onFieldCourseChange,
  excludedCourseIds = [],
  onExcludedChange,
  actionsDisabled,
}: {
  courses: Course[];
  sections: Section[];
  configs: Record<string, CourseSetupConfig>;
  onConfigChange: (
    sectionId: string,
    change: Partial<CourseSetupConfig>,
  ) => void;
  settings: SetupCoursesSettings | null;
  preferredDays?: string[];
  onRequiredDayChange?: (courseId: string, day: string | null) => void | Promise<unknown>;
  onConsecutiveDaysChange?: (
    courseId: string,
    rules: ConsecutiveDayRule[],
    requiredDay: string | null,
  ) => void | Promise<unknown>;
  onFieldCourseChange?: (courseCode: string, isField: boolean) => void | Promise<unknown>;
  excludedCourseIds?: string[];
  onExcludedChange?: (courseIds: string[]) => void;
  actionsDisabled: boolean;
}) {
  const [configuringCourseId, setConfiguringCourseId] = useState<string | null>(
    null,
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [componentDaysNotice, setComponentDaysNotice] = useState<string | null>(null);
  const sectionsWithComponentDays = (courseId: string) =>
    sections.filter((section) =>
      normalizeComponentRequiredDays(configs[section.id]?.componentRequiredDaysByCourseId?.[courseId]),
    );
  const [configFilter, setConfigFilter] = useState<"all" | ClassConfiguration>("all");

  const fieldCourseCodes = useMemo(
    () => new Set(settings?.field_course_codes ?? []),
    [settings?.field_course_codes],
  );
  const requiredDayRules = useMemo(
    () => settings?.forced_day_rules ?? [],
    [settings?.forced_day_rules],
  );
  const requiredDays = useMemo(
    () => new Map(requiredDayRules.map((rule) => [String(rule.course_id), rule.day])),
    [requiredDayRules],
  );
  const consecutiveRules = useMemo(
    () => settings?.consecutive_day_rules ?? [],
    [settings?.consecutive_day_rules],
  );
  const savedConsecutiveRules = (courseId: string) =>
    consecutiveRules.filter((rule) => String(rule.course_id) === courseId);
  const roomOptions = useMemo(
    () => settings?.preferred_room_options ?? [],
    [settings?.preferred_room_options],
  );
  const roomCodeById = useMemo(
    () => new Map(roomOptions.map((room) => [String(room.id), room.room_code])),
    [roomOptions],
  );
  const concentration = getForcedDayConcentration(requiredDayRules, [], "");
  const infer = (course: Course) =>
    inferInitialCourseClassConfig(
      course,
      configs,
      sections,
      fieldCourseCodes,
      requiredDays.get(course.id) ?? null,
      consecutiveRules,
    );

  const hybridEnabled =
    true;
  const minorSplitEnabled = true;
  const majorLectureSplitEnabled = true;
  const splitSettings = useMemo(
    () => ({
      minorEnabled: minorSplitEnabled,
      majorLectureEnabled: majorLectureSplitEnabled,
    }),
    [majorLectureSplitEnabled, minorSplitEnabled],
  );

  const [courseConfigs, setCourseConfigs] = useState<
    Record<string, CourseClassConfig>
  >(() => {
    const initial: Record<string, CourseClassConfig> = {};
    for (const course of courses) {
      initial[course.id] = infer(course);
    }
    return initial;
  });

  if (courses.some((course) => !courseConfigs[course.id])) {
    setCourseConfigs((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const course of courses) {
        if (!next[course.id]) {
          next[course.id] = inferInitialCourseClassConfig(
            course,
            configs,
            sections,
            fieldCourseCodes,
            requiredDays.get(course.id) ?? null,
            consecutiveRules,
          );
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }

  const withRequiredDay = useCallback(
    (course: Course, config: CourseClassConfig): CourseClassConfig => {
      const requiredDay = isConsecutive(config) ? null : requiredDays.get(course.id) ?? null;
      return requiredDay
        ? { ...asRegularClass(config), requiredDay }
        : { ...config, requiredDay: null };
    },
    [requiredDays],
  );
  const configFor = (course: Course): CourseClassConfig =>
    withRequiredDay(course, courseConfigs[course.id] ?? infer(course));

  const excluded = useMemo(() => new Set(excludedCourseIds), [excludedCourseIds]);
  const setIncluded = (courseIds: string[], include: boolean) => {
    const next = new Set(excluded);
    for (const id of courseIds) {
      if (include) next.delete(id);
      else next.add(id);
    }
    onExcludedChange?.(courses.map((course) => course.id).filter((id) => next.has(id)));
  };

  // Section configs to sync against. A bulk change passes a working copy that it updates
  // course by course, so each course builds on the previous one's section lists instead
  // of the (not yet re-rendered) `configs` prop.
  type SectionSync = {
    configs: Record<string, CourseSetupConfig>;
    onConfigChange: (sectionId: string, change: Partial<CourseSetupConfig>) => void;
  };

  const updateCourseConfig = (
    course: Course,
    changedConfig: CourseClassConfig,
    sync: SectionSync = { configs, onConfigChange },
  ) => {
    const updatedConfig = changedConfig;
    setCourseConfigs((prev) => ({
      ...prev,
      [course.id]: updatedConfig,
    }));

    syncCourseConfigToSectionConfigs(
      course,
      updatedConfig,
      sections,
      sync.configs,
      sync.onConfigChange,
    );

    const nextRules = consecutiveRulesForCourse(course.id, updatedConfig, sections);
    const nextRequiredDay = isConsecutive(updatedConfig) ? null : updatedConfig.requiredDay ?? null;
    if (!sameConsecutiveRules(nextRules, savedConsecutiveRules(course.id))) {
      void onConsecutiveDaysChange?.(course.id, nextRules, nextRequiredDay);
    } else if (nextRequiredDay !== (requiredDays.get(course.id) ?? null)) {
      void onRequiredDayChange?.(course.id, nextRequiredDay);
    }

    const nowField = updatedConfig.component === "field";
    if (
      isFieldSchedulingEligible(course) && course.roomTypeRequired !== "field" &&
      nowField !== isConfiguredFieldCourse(course, fieldCourseCodes)
    ) {
      void onFieldCourseChange?.(course.code, nowField);
    }
  };

  /** Applies a configuration; returns true when it cleared the course's Lecture/Laboratory Required Days. */
  const applyConfiguration = (
    course: Course,
    targetConfigType: ClassConfiguration,
    sync?: SectionSync,
  ): boolean => {
    const current = configFor(course);

    let nextDelivery: DeliveryMode = current.delivery;
    let nextHybridType = current.hybridType;

    if (targetConfigType === "regular") {
      if (nextDelivery === "hybrid") nextDelivery = "onsite";
      nextHybridType = undefined;
    } else if (targetConfigType === "split") {
      if (nextDelivery === "online" && !isOnlineSplitEligible(course, fieldCourseCodes)) nextDelivery = "onsite";
      if (nextDelivery === "hybrid" && !isHybridSplitEligible(course)) nextDelivery = "onsite";
      nextHybridType = nextDelivery === "hybrid" ? "split" : undefined;
    } else if (targetConfigType === "integrated") {
      if (nextDelivery === "online") nextDelivery = "hybrid";
      nextHybridType = nextDelivery === "hybrid" ? "laboratory" : undefined;
    }

    // Leaving Integrated clears its component days explicitly; they never
    // become a course-wide Required Day and are not restored later.
    const leavesIntegrated = current.configuration === "integrated" && targetConfigType !== "integrated";
    const clearsComponentDays = leavesIntegrated && sectionsWithComponentDays(course.id).length > 0;

    const leavesField = targetConfigType !== "regular" && current.component === "field" && !isFieldSchedulingEligible(course);
    updateCourseConfig(course, {
      ...current,
      ...(leavesField ? { component: "lecture", preferredRoomId: null } : {}),
      configuration: targetConfigType,
      delivery: nextDelivery,
      hybridType: nextHybridType,
      componentRequiredDays:
        targetConfigType === "integrated" && current.configuration === "integrated"
          ? current.componentRequiredDays
          : {},
      ...(targetConfigType === "regular" ? {} : { consecutiveDays: null, preferredStartDay: null, meetingDays: null }),
      sectionScope: "all",
      selectedSectionIds: sections.map((s) => s.id),
    }, sync);
    return clearsComponentDays;
  };

  const handleSelectConfiguration = (
    course: Course,
    targetConfigType: ClassConfiguration,
  ) => {
    if (applyConfiguration(course, targetConfigType)) {
      setComponentDaysNotice(
        `${course.code}'s Lecture and Laboratory Required Days were cleared because it is no longer Integrated.`,
      );
    }
  };

  /** Moves several courses to one configuration in a single pass. */
  const applyConfigurationToRows = (
    targetRows: SetupCourseTableRow[],
    targetConfigType: ClassConfiguration,
  ) => {
    const working: Record<string, CourseSetupConfig> = { ...configs };
    const sync: SectionSync = {
      configs: working,
      onConfigChange: (sectionId, change) => {
        working[sectionId] = { ...working[sectionId], ...change };
        onConfigChange(sectionId, change);
      },
    };
    const cleared = targetRows
      .filter((row) => applyConfiguration(row.course, targetConfigType, sync))
      .map((row) => row.course.code);
    if (cleared.length === 1) {
      setComponentDaysNotice(
        `${cleared[0]}'s Lecture and Laboratory Required Days were cleared because it is no longer Integrated.`,
      );
    } else if (cleared.length > 1) {
      setComponentDaysNotice(
        `Lecture and Laboratory Required Days were cleared for ${cleared.join(", ")} because they are no longer Integrated.`,
      );
    }
  };

  const handleDeliveryChange = (
    course: Course,
    nextDelivery: DeliveryMode,
  ) => {
    const current = configFor(course);

    const hybridAllowed = current.configuration === "split"
      ? isHybridSplitEligible(course)
      : current.configuration === "integrated"
        ? isHybridSchedulingEligible(course, hybridEnabled, fieldCourseCodes)
        : false;
    const onlineAllowed = current.configuration === "split"
      ? isOnlineSplitEligible(course, fieldCourseCodes)
      : current.configuration !== "regular" || !hasLectureAndLaboratoryComponents(course, fieldCourseCodes);
    const effectiveDelivery =
      (nextDelivery === "hybrid" && !hybridAllowed) || (nextDelivery === "online" && !onlineAllowed)
        ? "onsite"
        : nextDelivery;
    const hybridType = effectiveDelivery === "hybrid"
      ? current.configuration === "split"
        ? "split"
        : current.configuration === "integrated"
          ? "laboratory"
          : undefined
      : undefined;

    updateCourseConfig(course, {
      ...current,
      delivery: effectiveDelivery,
      hybridType,
    });
  };

  const rows = useMemo<SetupCourseTableRow[]>(() => {
    return courses.map((course) => {
      const isField = isConfiguredFieldCourse(course, fieldCourseCodes);
      const base =
        courseConfigs[course.id] ??
        inferInitialCourseClassConfig(course, configs, sections, fieldCourseCodes, null, consecutiveRules);
      const config = withRequiredDay(course, base);
      const oneMeeting = config.requiredDay !== null;

      // Regular is always available: for lecture + laboratory units the server assigns the
      // lecture and laboratory sessions automatically. Integrated stays optional (Hybrid,
      // Lecture/Laboratory Required Days). Split Session is never offered to a course with
      // laboratory units.
      const hasComponents = hasLectureAndLaboratoryComponents(course, fieldCourseCodes);

      const canSplit = !oneMeeting && isBalancedSplitSchedulingEligible(course, splitSettings);

      const canIntegrated = !oneMeeting && hasComponents;

      return {
        course,
        included: !excluded.has(course.id),
        isField: isField || config.component === "field",
        config,
        eligibility: {
          regular: true,
          split: canSplit,
          integrated: canIntegrated,
        },
      };
    });
  }, [
    configs,
    consecutiveRules,
    courseConfigs,
    courses,
    excluded,
    fieldCourseCodes,
    sections,
    splitSettings,
    withRequiredDay,
  ]);

  const includedCount = rows.filter((row) => row.included).length;
  const regularCount = useMemo(
    () => rows.filter((r) => r.config.configuration === "regular").length,
    [rows],
  );
  const splitCount = useMemo(
    () => rows.filter((r) => r.config.configuration === "split").length,
    [rows],
  );
  const integratedCount = useMemo(
    () => rows.filter((r) => r.config.configuration === "integrated").length,
    [rows],
  );

  const filteredRows = useMemo(() => {
    let result = rows;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter(
        (r) =>
          r.course.code.toLowerCase().includes(q) ||
          r.course.name.toLowerCase().includes(q),
      );
    }
    if (configFilter !== "all") {
      result = result.filter((r) => r.config.configuration === configFilter);
    }
    return result;
  }, [rows, searchQuery, configFilter]);

  const configuringRow = useMemo(
    () => rows.find((r) => r.course.id === configuringCourseId) ?? null,
    [rows, configuringCourseId],
  );

  const renderConfigCheckbox = (
    row: SetupCourseTableRow,
    targetType: ClassConfiguration,
    label: string,
  ) => {
    const isCurrent = row.config.configuration === targetType;
    const isPartial =
      isCurrent &&
      row.config.sectionScope === "selected" &&
      row.config.selectedSectionIds.length > 0 &&
      row.config.selectedSectionIds.length < sections.length;

    const checked = isCurrent;
    const eligible = row.eligibility[targetType];
    // Unavailable boxes get their own visible "locked" look instead of fading
    // to near-invisible against the light row background.
    const unavailable = !eligible || !row.included;

    return (
      <div className="flex flex-col items-center justify-center gap-0.5">
        <button
          type="button"
          role="checkbox"
          aria-checked={isPartial ? "mixed" : checked ? "true" : "false"}
          aria-label={`${label} for ${row.course.code}`}
          title={
            targetType !== "regular" && row.config.requiredDay
              ? `The Required Day (${row.config.requiredDay}) holds this course to one meeting. Clear it in Configure first.`
              : undefined
          }
          disabled={actionsDisabled || !eligible || !row.included}
          onClick={() => handleSelectConfiguration(row.course, targetType)}
          className={`inline-flex h-6 w-6 items-center justify-center rounded-md border-2 transition disabled:cursor-not-allowed ${
            checked
              ? "border-[#4e0a10] bg-[#4e0a10] text-white shadow-2xs disabled:opacity-50"
              : isPartial
                ? "border-[#4e0a10] bg-white text-[#4e0a10] disabled:opacity-50"
                : unavailable
                  ? "border-dashed border-slate-300 bg-slate-100 text-transparent"
                  : "border-slate-400 bg-white text-transparent shadow-2xs hover:border-[#4e0a10] hover:bg-[#4e0a10]/[0.04] disabled:opacity-60"
          }`}
        >
          {isPartial ? (
            <Minus className="h-3.5 w-3.5 stroke-[3]" />
          ) : checked ? (
            <Check className="h-3.5 w-3.5 stroke-[3]" />
          ) : null}
        </button>
        {isPartial && (
          <span className="text-[10px] font-black text-[#4e0a10] leading-none">
            {row.config.selectedSectionIds.length}/{sections.length}
          </span>
        )}
      </div>
    );
  };

  const allIncluded = rows.length > 0 && includedCount === rows.length;
  const someIncluded = includedCount > 0 && !allIncluded;

  // Category header checkbox. It acts on the visible (searched/filtered), included courses
  // that can take this configuration. Checked = all of them use it; mixed = some do.
  // Each course always has exactly one configuration, so clearing Split or Integrated moves
  // those courses back to Regular, and a fully checked Regular box cannot be cleared.
  const renderConfigHeader = (targetType: ClassConfiguration, label: string) => {
    const scope = filteredRows.filter((row) => row.included && row.eligibility[targetType]);
    const selectedCount = scope.filter((row) => row.config.configuration === targetType).length;
    const allSelected = scope.length > 0 && selectedCount === scope.length;
    const someSelected = selectedCount > 0 && !allSelected;
    const lockedOn = targetType === "regular" && allSelected;
    const disabled = actionsDisabled || scope.length === 0 || lockedOn;
    const title = scope.length === 0
      ? `No included course can use ${label}.`
      : lockedOn
        ? "Every course needs a configuration. Choose Split or Integrated to move courses off Regular."
        : allSelected
          ? `Move all ${label} courses back to Regular`
          : `Set all eligible courses to ${label}`;

    return (
      <label
        title={title}
        className={`inline-flex items-center gap-1.5 ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}
      >
        <input
          type="checkbox"
          aria-label={`Set every eligible course to ${label}`}
          checked={allSelected}
          ref={(input) => {
            if (input) input.indeterminate = someSelected;
          }}
          disabled={disabled}
          onChange={() =>
            allSelected
              ? applyConfigurationToRows(scope, "regular")
              : applyConfigurationToRows(
                  scope.filter((row) => row.config.configuration !== targetType),
                  targetType,
                )
          }
          className="h-3.5 w-3.5 accent-[#4e0a10] disabled:cursor-not-allowed disabled:opacity-50"
        />
        <span>{label}</span>
      </label>
    );
  };

  const courseColumns: ColumnDef<SetupCourseTableRow>[] = [
    {
      id: "include",
      size: 44,
      enableSorting: false,
      meta: { align: "center" },
      header: () => (
        <input
          type="checkbox"
          aria-label="Include every course"
          checked={allIncluded}
          ref={(input) => {
            if (input) input.indeterminate = someIncluded;
          }}
          disabled={actionsDisabled || rows.length === 0}
          onChange={(e) => setIncluded(rows.map((row) => row.course.id), e.target.checked)}
          className="h-3.5 w-3.5 accent-[#4e0a10]"
        />
      ),
      cell: ({ row: { original } }) => (
        <input
          type="checkbox"
          aria-label={`Include ${original.course.code} in generation`}
          checked={original.included}
          disabled={actionsDisabled}
          onChange={(e) => setIncluded([original.course.id], e.target.checked)}
          className="h-3.5 w-3.5 accent-[#4e0a10]"
        />
      ),
    },
    {
      id: "course",
      accessorFn: (row) => row.course.code,
      header: "Course",
      cell: ({
        row: {
          original: { course, included, isField, config },
        },
      }) => {
        const CourseIcon = courseIcon(course, isField);
        const hasSectionOverride =
          config.sectionScope === "selected" &&
          config.selectedSectionIds.length < sections.length;
        const preferredRoomCode = config.preferredRoomId
          ? roomCodeById.get(config.preferredRoomId) ?? null
          : null;

        return (
          <div className={`flex items-start gap-2 py-0.5 min-w-[120px] ${included ? "" : "opacity-50"}`}>
            <span
              aria-hidden="true"
              className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#4e0a10]/10 text-[#4e0a10]"
            >
              <CourseIcon className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <p className="text-xs font-black leading-tight text-slate-900">
                  {course.code}
                </p>
                {!included && (
                  <span className="inline-flex rounded bg-slate-100 px-1 py-0.5 text-[9px] font-black uppercase text-slate-500">
                    Excluded
                  </span>
                )}
                {hasSectionOverride && (
                  <span className="inline-flex rounded bg-amber-50 px-1 py-0.5 text-[9px] font-bold text-amber-800 border border-amber-200">
                    {config.selectedSectionIds.length}/{sections.length} sections
                  </span>
                )}
                {isConsecutive(config) && (
                  <span
                    title="Consecutive Days"
                    className="inline-flex items-center gap-0.5 rounded bg-teal-50 px-1 py-0.5 text-[9px] font-black uppercase text-teal-800"
                  >
                    <ListOrdered className="h-2.5 w-2.5" />
                    {consecutiveSummary(
                      config.consecutiveDays ?? DEFAULT_CONSECUTIVE_DAYS,
                      config.preferredStartDay ?? null,
                      config.meetingDays ?? null,
                    )}
                  </span>
                )}
                {config.requiredDay && (
                  <span
                    title="Required Day"
                    className="inline-flex items-center gap-0.5 rounded bg-violet-50 px-1 py-0.5 text-[9px] font-black uppercase text-violet-800"
                  >
                    <CalendarDays className="h-2.5 w-2.5" />
                    {config.requiredDay}
                  </span>
                )}
                {config.configuration === "integrated" && (() => {
                  const pinned = sectionsWithComponentDays(course.id);
                  if (pinned.length === 0) return null;
                  const shared = config.componentRequiredDays !== undefined
                    ? formatComponentRequiredDays(config.componentRequiredDays)
                    : "";
                  const perSection = pinned
                    .map((section) => `${section.name}: ${formatComponentRequiredDays(configs[section.id]?.componentRequiredDaysByCourseId?.[course.id])}`)
                    .join("\n");
                  return (
                    <span
                      title={`Lecture/Laboratory Required Days\n${perSection}`}
                      className="inline-flex items-center gap-0.5 rounded bg-violet-50 px-1 py-0.5 text-[9px] font-black text-violet-800"
                    >
                      <CalendarDays className="h-2.5 w-2.5" />
                      {shared && pinned.length === sections.length
                        ? shared
                        : shared
                          ? `${shared} (${pinned.length}/${sections.length} sections)`
                          : "Lecture/Lab days vary by section"}
                    </span>
                  );
                })()}
                {preferredRoomCode && (
                  <span
                    title="Preferred Room"
                    className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1 py-0.5 text-[9px] font-black uppercase text-sky-800"
                  >
                    <DoorOpen className="h-2.5 w-2.5" />
                    {preferredRoomCode}
                  </span>
                )}
              </div>
              <p className="whitespace-nowrap text-[11px] font-semibold leading-tight text-slate-600 mt-0.5">
                {course.name}
              </p>
            </div>
          </div>
        );
      },
    },
    {
      id: "regular",
      header: () => renderConfigHeader("regular", "Regular"),
      size: 70,
      enableSorting: false,
      meta: { align: "center" },
      cell: ({ row: { original } }) => renderConfigCheckbox(original, "regular", "Regular"),
    },
    {
      id: "split",
      header: () => renderConfigHeader("split", "Split"),
      size: 70,
      enableSorting: false,
      meta: { align: "center" },
      cell: ({ row: { original } }) => renderConfigCheckbox(original, "split", "Split"),
    },
    {
      id: "integrated",
      header: () => renderConfigHeader("integrated", "Integrated"),
      size: 90,
      enableSorting: false,
      meta: { align: "center" },
      cell: ({ row: { original } }) => renderConfigCheckbox(original, "integrated", "Integrated"),
    },
    {
      id: "delivery",
      header: "Delivery Mode",
      size: 200,
      enableSorting: false,
      meta: { align: "center" },
      cell: DeliveryModeCell,
    },
    {
      id: "duration",
      header: "Duration",
      // Wide enough for "Laboratory 3h Face to Face" on one line; the Course
      // column absorbs the difference.
      size: 220,
      enableSorting: false,
      meta: { align: "center" },
      cell: ({ row: { original: { config, course } } }) => {
        const shape = durationShape(config);
        if (shape === "hybrid-split" || isIntegratedShape(shape)) {
          return (
            <span className="inline-flex flex-col items-center gap-0.5">
              <span className="whitespace-nowrap text-[9px] font-black uppercase tracking-wide text-slate-500">
                {shape === "hybrid-split"
                  ? "Hybrid Split"
                  : shape === "hybrid-laboratory"
                    ? "Integrated Hybrid"
                    : "Integrated On-site"}
              </span>
              {meetingParts(config, course).map((part) => (
                <span
                  key={part.label}
                  className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] font-black text-slate-800"
                >
                  <Clock3 className="h-3 w-3 text-slate-400" />
                  {isIntegratedShape(shape) ? `${part.label} ` : ""}
                  {formatHours(part.minutes / 60)} {part.mode}
                </span>
              ))}
            </span>
          );
        }
        return (
          <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-black text-slate-800">
            <Clock3 className="h-3 w-3 text-slate-400" />
            {durationLabel(config, course)}
          </span>
        );
      },
    },
    {
      id: "configure",
      header: "Configure",
      size: 95,
      enableSorting: false,
      meta: { align: "right" },
      cell: ({ row: { original: { course, included } } }) => {
        const isSelected = configuringCourseId === course.id;
        return (
          <button
            type="button"
            disabled={actionsDisabled || !included}
            onClick={() => setConfiguringCourseId(course.id)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold shadow-2xs transition disabled:cursor-not-allowed disabled:opacity-50 ${
              isSelected
                ? "border-[#4e0a10] bg-[#4e0a10] text-white"
                : "border-slate-300 bg-white text-slate-700 hover:border-[#4e0a10] hover:bg-slate-50 hover:text-[#4e0a10]"
            }`}
          >
            <Settings2 className="h-3.5 w-3.5" />
            Configure
          </button>
        );
      },
    },
  ];

  const courseTable = useDataTable<SetupCourseTableRow>({
    data: filteredRows,
    columns: courseColumns,
    pageSize: false,
    getRowId: (row) => String(row.course.id),
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {componentDaysNotice && (
        <div
          role="status"
          className="flex items-start justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900"
        >
          <span className="flex items-start gap-1.5">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {componentDaysNotice}
          </span>
          <button
            type="button"
            onClick={() => setComponentDaysNotice(null)}
            className="shrink-0 font-bold text-amber-900 underline-offset-2 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <SearchInput
            compact
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search course code or name..."
            aria-label="Search courses"
            containerClassName="relative min-w-[220px]"
          />

          <div className="flex items-center gap-1">
            {(
              [
                { id: "all", label: "All", count: rows.length },
                { id: "regular", label: "Regular", count: regularCount },
                { id: "split", label: "Split", count: splitCount },
                { id: "integrated", label: "Integrated", count: integratedCount },
              ] as const
            ).map((filter) => (
              <button
                key={filter.id}
                type="button"
                onClick={() => setConfigFilter(filter.id)}
                aria-pressed={configFilter === filter.id}
                className={`selection-indicator inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                  configFilter === filter.id
                    ? "shadow-2xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                <span>{filter.label}</span>
                <span
                  className="selection-indicator-count rounded-full bg-slate-200 px-1.5 py-0.2 text-[10px] font-black text-slate-700"
                >
                  {filter.count}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
          <span className="flex items-center gap-1.5 rounded-md bg-slate-100 px-2 py-1 text-slate-700">
            <Layers className="h-3.5 w-3.5 text-slate-500" />
            <span className="font-bold">{sections.length}</span> Section{sections.length === 1 ? "" : "s"}
          </span>
          <span className="flex items-center gap-1.5 rounded-md bg-slate-100 px-2 py-1 text-slate-700">
            <span className="font-bold">{includedCount}</span> of {rows.length} Course{rows.length === 1 ? "" : "s"} included
          </span>
        </div>
      </div>

      {rows.length > 0 && includedCount === 0 && (
        <p
          role="alert"
          className="flex items-start gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Every course is unchecked. Include at least one course to generate a schedule.
        </p>
      )}

      {concentration && (
        <p
          role="alert"
          className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Same-day concentration warning: all {concentration.courseCount} Required Day courses
            are assigned to {concentration.day}. Room and faculty availability on that day should
            be reviewed.
          </span>
        </p>
      )}

      <DeliveryModeContext.Provider value={{ actionsDisabled, fieldCourseCodes, hybridEnabled, onChange: handleDeliveryChange }}>
        <DataTable
          table={courseTable}
          variant="embedded"
          className="flex min-h-0 w-full flex-col overflow-hidden rounded-xl border border-slate-200 shadow-2xs"
          scrollClassName="min-h-0 overflow-auto"
          headerId="generator-setup-head"
          ariaLabel="Course setup"
          emptyState={
            <p className="text-xs font-semibold text-slate-500 py-8 text-center">
              {searchQuery || configFilter !== "all"
                ? "No courses match the search and filter criteria."
                : "This curriculum has no courses for the selected year level and semester."}
            </p>
          }
        />
      </DeliveryModeContext.Provider>

      {configuringRow && (
        <ConfigureClassSidebar
          course={configuringRow.course}
          sections={sections}
          initialConfig={configuringRow.config}
          componentDaysBySection={Object.fromEntries(
            sections.map((section) => [
              section.id,
              configs[section.id]?.componentRequiredDaysByCourseId?.[configuringRow.course.id] ?? null,
            ]),
          )}
          isFieldCourse={configuringRow.isField}
          roomOptions={roomOptions}
          sundayClassesEnabled={settings?.sunday_classes_enabled ?? true}
          preferredDays={preferredDays}
          disabled={actionsDisabled}
          onClose={() => setConfiguringCourseId(null)}
          onSave={(updatedConfig) => {
            updateCourseConfig(configuringRow.course, updatedConfig);
            setConfiguringCourseId(null);
          }}
        />
      )}
    </div>
  );
}
