import {
  BookOpen,
  CalendarDays,
  CalendarRange,
  Check,
  Clock3,
  DoorOpen,
  ListOrdered,
  MapPin,
  ShieldCheck,
  Split,
} from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import { useState } from "react";
import DataTable from "../../../../components/ui/DataTable";
import Modal from "../../../../components/ui/Modal";
import { useDataTable } from "../../../../components/ui/useDataTable";
import { useGenerationRun } from "../hooks/useGenerationRun";
import type { Course, Section, Semester } from "../types";
import { isConfiguredFieldCourse } from "../schedulingConfigurationEligibility";
import { yearLevelStateCondition } from "./yearLevelStateCondition";
import SchedulingConditions, { type SchedulingCondition } from "./SchedulingConditions";
import { yearLabel } from "./yearLabel";
import type { YearLevelScheduleState } from "./yearLevelGenerationEligibility";
import type { GenerationScope } from "./generationTypes";
import {
  consecutiveRulesBySection,
  consecutiveSummary,
  type ConsecutiveDayRule,
  type DeliveryMode,
} from "./courseClassConfig";
import { deliveryModeTones } from "./deliveryModeTones";
import PlottedCourseBadge from "./PlottedCourseBadge";
import SchedulingStatusPanel from "./SchedulingStatusPanel";
import WicarsSchedulingAssistant from "./WicarsSchedulingAssistant";

export type ReviewCourseRow = {
  course: Course;
  hybrid: boolean;
  integratedOnSite?: boolean;
  /** How the course is delivered, as chosen in Setup Courses. */
  delivery?: DeliveryMode;
  field?: boolean;
  split: boolean;
  preferredRoom?: string | null;
  /** Lecture/Laboratory Required Day labels, with sections when they differ. */
  componentDays?: string[];
};

export type ReviewRule = {
  label: string;
  detail: string;
  kind: "core" | "setup";
};

function RuleGroup({
  title,
  rules,
  tone,
  empty,
}: {
  title: string;
  rules: ReviewRule[];
  tone: string;
  empty?: string;
}) {
  return (
    <div>
      <p className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">
        {title}
        <span className="tabular-nums text-slate-400">{rules.length}</span>
      </p>
      {rules.length === 0 ? (
        <p className="px-3 py-2 text-[11px] font-medium text-slate-500">{empty}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {rules.map((rule) => (
            <li key={rule.label} className="flex items-start gap-2 px-3 py-1.5">
              <Check className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${tone}`} aria-hidden="true" />
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-slate-800">{rule.label}</span>
                <span className="block text-[11px] font-medium leading-snug text-slate-500">
                  {rule.detail}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const elapsedLabel =(ms: number) => {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return minutes > 0
    ? `${minutes}m ${String(seconds).padStart(2, "0")}s`
    : `${seconds}s`;
};

function Panel({
  icon: Icon,
  title,
  meta,
  children,
  className = "",
}: {
  icon: typeof BookOpen;
  title: string;
  meta?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white ${className}`}
    >
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-3 py-2">
        <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-700">
          <Icon className="h-3.5 w-3.5 text-[#4e0a10]" />
          {title}
        </h3>
        {meta && (
          <span className="shrink-0 text-[11px] font-medium tabular-nums text-slate-500">
            {meta}
          </span>
        )}
      </header>
      {children}
    </section>
  );
}

type PlanRow = ReviewCourseRow & {
  forcedDays: string[];
  field: boolean;
  consecutive: string | null;
  consecutiveDays: number | null;
};

const DELIVERY_LABEL: Record<DeliveryMode, string> = {
  onsite: "On-site",
  hybrid: "Hybrid",
  online: "Online",
};

const meetingsLabel = (row: PlanRow) =>
  row.consecutiveDays
    ? `${row.consecutiveDays} back-to-back days`
    : row.hybrid
      ? "Integrated"
      : row.split
        ? "Two sessions a week"
        : "Single meeting";

const meetingsDetail = (row: PlanRow) =>
  row.consecutiveDays
    ? "One meeting each day"
    : row.hybrid
      ? "Lecture and laboratory meet separately"
      : row.split
        ? "Split across two days"
        : "Once a week";

const RULE_TONE = "border border-slate-200 bg-white text-slate-700";

const planColumns: ColumnDef<PlanRow>[] = [
  {
    id: "course",
    accessorFn: (row) => row.course.code,
    header: "Course",
    meta: { cellClassName: "min-w-[12rem]" },
    cell: ({ row }) => (
      <>
        <span className="block text-xs font-bold text-slate-900">{row.original.course.code}</span>
        <span className="block text-[11px] font-medium leading-snug text-slate-500">{row.original.course.name}</span>
      </>
    ),
  },
  {
    id: "units",
    accessorFn: (row) => Number(row.course.units) || 0,
    header: "Units",
    meta: { align: "right", cellClassName: "whitespace-nowrap tabular-nums text-slate-900" },
  },
  {
    id: "meetings",
    accessorFn: meetingsLabel,
    header: "Meetings",
    meta: { cellClassName: "whitespace-nowrap" },
    cell: ({ row: { original: row } }) => (
      <>
        <span className="block text-xs font-semibold text-slate-800">{meetingsLabel(row)}</span>
        <span className="block text-[11px] font-medium text-slate-500">{meetingsDetail(row)}</span>
      </>
    ),
  },
  {
    id: "rules",
    header: "Delivery and rules",
    enableSorting: false,
    cell: ({ row: { original: row } }) => (
      <span className="flex flex-wrap gap-1">
        {row.field ? (
          <Tag tone="bg-amber-50 text-amber-800">
            <MapPin className="h-2.5 w-2.5" />
            Field
          </Tag>
        ) : (
          <Tag tone={deliveryModeTones[row.delivery ?? "onsite"]}>
            {DELIVERY_LABEL[row.delivery ?? "onsite"]}
          </Tag>
        )}
        {row.forcedDays.map((day) => (
          <Tag key={day} tone={RULE_TONE}>
            <CalendarDays className="h-2.5 w-2.5" />
            {day}
          </Tag>
        ))}
        {(row.componentDays ?? []).map((label) => (
          <Tag key={label} tone={RULE_TONE}>
            <CalendarDays className="h-2.5 w-2.5" />
            {label}
          </Tag>
        ))}
        {row.split && <Tag tone={RULE_TONE}>Split</Tag>}
        {row.consecutive && (
          <Tag tone={RULE_TONE}>
            <ListOrdered className="h-2.5 w-2.5" />
            {row.consecutive}
          </Tag>
        )}
        {row.preferredRoom && (
          <Tag tone={RULE_TONE}>
            <DoorOpen className="h-2.5 w-2.5" />
            {row.preferredRoom}
          </Tag>
        )}
      </span>
    ),
  },
];

function Tag({ tone, children }: { tone: string; children: React.ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-semibold ${tone}`}
    >
      {children}
    </span>
  );
}

function GeneratingView({ scopeLabel }: { scopeLabel: string }) {
  const run = useGenerationRun();
  // Every state below comes straight from the run record: the queue status,
  // the worker's pickup, the engine's own "still searching" report, and the
  // final outcome. The engine reports no percentage, so none is shown.
  const searching = run.status === "running" && run.failure?.provisional === true;
  const bottleneck = searching ? run.failure?.bottleneck : null;
  const view: {
    tone: "active" | "done" | "error";
    title: string;
    description: string;
    /** Lifecycle position: 0 queued, 1 generating, 2 finished. */
    position: 0 | 1 | 2;
    notice: { tone: "warn" | "error"; text: string } | null;
  } =
    run.status === "completed"
      ? {
          tone: "done",
          title: "Timetable ready",
          description: "Opening the generation result for review.",
          position: 2,
          notice: null,
        }
      : run.status === "failed"
        ? {
            tone: "error",
            title: "Generation stopped",
            description: "No timetable was saved. Review the details to adjust the setup and try again.",
            position: 2,
            notice: run.errorMessage ? { tone: "error", text: run.errorMessage } : null,
          }
        : searching
          ? {
              tone: "active",
              title: "Still searching for a timetable",
              description: "The engine is trying further arrangements for the remaining courses.",
              position: 1,
              notice: !bottleneck && run.failure?.message ? { tone: "warn", text: run.failure.message } : null,
            }
          : run.status === "running"
            ? {
                tone: "active",
                title: "Arranging classes",
                description: "Placing the remaining courses while checking room availability, scheduling conflicts, and required days.",
                position: 1,
                notice: null,
              }
            : {
                tone: "active",
                title: "Queued for the scheduler",
                description: "The run is queued and starts as soon as a scheduling worker picks it up.",
                position: 0,
                notice: run.workerStalled
                  ? {
                      tone: "warn",
                      text: "The run has not been picked up yet. If this continues, verify that a worker is consuming the scheduling queue.",
                    }
                  : null,
              };

  const lifecycle = ["Queued", "Generating", view.tone === "error" ? "Stopped" : "Ready"];
  const assistantPose = run.workerStalled ? "waiting" : bottleneck ? "confused" : "working";

  return (
    <SchedulingStatusPanel busy={view.tone === "active"}>
      {view.tone === "active" && (
        <WicarsSchedulingAssistant pose={assistantPose} />
      )}

      {bottleneck && (
        <blockquote className="relative mt-4 w-full rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-950">
          <span aria-hidden="true" className="absolute -top-2 left-1/2 -ml-3 h-2.5 w-2.5 rounded-full border border-amber-200 bg-amber-50" />
          <span aria-hidden="true" className="absolute -top-4 left-1/2 h-1.5 w-1.5 rounded-full border border-amber-200 bg-amber-50" />
          {bottleneck.section_name
            ? `I’m having trouble scheduling ${bottleneck.section_name}.`
            : "I’m having trouble scheduling one of the sections."}{" "}
          {bottleneck.detected_cause && <>{bottleneck.detected_cause}{" "}</>}
          I’ll keep looking for an arrangement that fits.
        </blockquote>
      )}

      <h2 className="mt-3 text-xl font-bold leading-tight text-text">{view.title}</h2>
      <p className="mt-1.5 text-xs font-semibold text-slate-600">{scopeLabel}</p>
      {!bottleneck && <p className="mt-3 text-sm leading-relaxed text-muted">{view.description}</p>}

      <div className="mt-6 w-full max-w-xs" aria-label={`Run status: ${lifecycle[view.position]}`}>
        <div className="flex gap-1.5" aria-hidden="true">
          {lifecycle.map((label, index) => (
            <span
              key={label}
              className={`h-1 flex-1 overflow-hidden rounded-full transition-colors duration-500 ${
                index < view.position || (index === view.position && view.tone !== "active")
                  ? view.tone === "error" && index === view.position
                    ? "bg-rose-600"
                    : view.tone === "done"
                      ? "bg-stage-done"
                      : "bg-primary"
                  : index === view.position
                    ? "bg-[linear-gradient(90deg,rgba(78,10,16,0.15)_0%,rgba(78,10,16,0.75)_50%,rgba(78,10,16,0.15)_100%)] bg-[length:200%_100%] motion-safe:animate-shimmer"
                    : "bg-stage-idle"
              }`}
            />
          ))}
        </div>
        <div className="mt-1.5 flex text-[10px] font-bold uppercase tracking-wide">
          {lifecycle.map((label, index) => (
            <span
              key={label}
              className={`flex-1 ${index === 0 ? "text-left" : index === 2 ? "text-right" : "text-center"} ${
                index <= view.position ? "text-slate-700" : "text-slate-400"
              }`}
            >
              {label}
            </span>
          ))}
        </div>
      </div>

      <p className="mt-5 inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums text-muted">
        <Clock3 className="h-3.5 w-3.5" />
        {elapsedLabel(run.elapsedMs)} elapsed
      </p>

      {view.notice && (
        <p
          className={`mt-5 w-full rounded-lg px-3 py-2 text-left text-xs font-semibold leading-relaxed ${
            view.notice.tone === "error" ? "bg-rose-50 text-rose-800" : "bg-amber-50 text-stage-warnText"
          }`}
        >
          {view.notice.text}
        </p>
      )}
    </SchedulingStatusPanel>
  );
}

export default function ReviewGenerateStep({
  activeSemester,
  yearLevel,
  sections,
  courseRows,
  preferredDays = [],
  forcedDayRules,
  consecutiveDayRules = [],
  fieldCourseCodes,
  activeRules,
  generating,
  blockedReason,
  yearState = null,
  generationScope,
  onRetryScope,
}: {
  activeSemester: Semester | null;
  yearLevel: number;
  sections: Section[];
  courseRows: ReviewCourseRow[];
  preferredDays?: string[];
  forcedDayRules: Array<{ course_id: number; day: string }>;
  consecutiveDayRules?: ConsecutiveDayRule[];
  fieldCourseCodes: string[];
  activeRules: ReviewRule[];
  generating: boolean;
  blockedReason: string | null;
  yearState?: YearLevelScheduleState | null;
  generationScope?: GenerationScope;
  onRetryScope?: () => void;
}) {
  const [plottedCoursesOpener, setPlottedCoursesOpener] = useState<HTMLButtonElement | null>(null);
  const coursesById = new Map(courseRows.map(({ course }) => [Number(course.id), course]));
  const plottedSections = generationScope?.sections.filter((section) => section.existing_course_ids.length > 0) ?? [];
  const eligibleCourses = generationScope
    ? new Set(generationScope.sections.flatMap((section) => section.eligible_course_ids))
    : null;
  const plannedCourses = eligibleCourses ? courseRows.filter(({ course }) => eligibleCourses.has(Number(course.id))) : courseRows;
  const coreRules = activeRules.filter((rule) => rule.kind === "core");
  const setupRules = activeRules.filter((rule) => rule.kind === "setup");
  const hybridCourses = plannedCourses.filter((row) => row.hybrid);
  const splitCourses = plannedCourses.filter((row) => row.split);
  const fieldCodes = new Set(fieldCourseCodes);
  const forcedDaysByCourseId = new Map<string, string[]>();
  forcedDayRules.forEach((rule) => {
    const key = String(rule.course_id);
    forcedDaysByCourseId.set(key, [
      ...(forcedDaysByCourseId.get(key) ?? []),
      rule.day,
    ]);
  });

  const consecutiveFor = (courseId: string) => {
    const bySection = consecutiveRulesBySection(courseId, consecutiveDayRules, sections);
    const first = bySection.values().next().value as ConsecutiveDayRule | undefined;
    if (!first) return { consecutive: null, consecutiveDays: null };
    const scope =
      bySection.size < sections.length
        ? ` · ${sections.filter((section) => bySection.has(section.id)).map((section) => section.name).join(", ")}`
        : "";
    return {
      consecutive: `${consecutiveSummary(first.day_count, first.preferred_start_day, first.meeting_days ?? null)}${scope}`,
      consecutiveDays: first.day_count,
    };
  };

  const planRows: PlanRow[] = plannedCourses.map((row) => ({
    ...row,
    forcedDays: forcedDaysByCourseId.get(String(row.course.id)) ?? [],
      field: Boolean(row.field || isConfiguredFieldCourse(row.course, fieldCodes)),
    ...consecutiveFor(String(row.course.id)),
  }));
  const splitLoad = hybridCourses.length + splitCourses.length;
  // Same triggers and wording as the former stacked banners, gathered into one collapsible list.
  const yearLevelCondition = yearLevelStateCondition(yearState);
  const conditions: SchedulingCondition[] = [
    ...(yearLevelCondition ? [yearLevelCondition] : []),
    ...(splitLoad >= 3
      ? [{
          id: "split-load",
          tone: "warning" as const,
          icon: Split,
          title: "Longer run time",
          text: `The plan includes ${splitLoad} courses configured for two meetings. Splitting raises the search budget, so this run may take longer.`,
        }]
      : []),
    ...(preferredDays.length > 0
      ? [{
          id: "preferred-days",
          tone: "warning" as const,
          icon: CalendarRange,
          title: "Preferred Days only",
          text: `Classes are limited to the Preferred Days (${preferredDays.join(", ")}). Fewer days leave less room, and a load the days cannot hold fails the run instead of using another day.`,
        }]
      : []),
  ];

  const planTable = useDataTable<PlanRow>({
    data: planRows,
    columns: planColumns,
    pageSize: false,
    getRowId: (row) => String(row.course.id),
  });

  const semesterLabel = activeSemester
    ? `${activeSemester.semester.toUpperCase()} Semester`
    : "No active semester";
  const fullSemesterLabel = activeSemester
    ? `${activeSemester.academic_year} · ${semesterLabel}`
    : semesterLabel;

  return (
    <div className="flex flex-1 flex-col gap-2.5">
      {generating ? (
        <GeneratingView
          scopeLabel={`${yearLabel(yearLevel, sections)} · ${fullSemesterLabel}`}
        />
      ) : (
        <>
          {plottedSections.length > 0 && (
            <button
              type="button"
              aria-haspopup="dialog"
              className="scheduler-dialog-button self-start"
              onClick={(event) => setPlottedCoursesOpener(event.currentTarget)}
            >
              <ListOrdered className="h-4 w-4" aria-hidden="true" />
              View already plotted courses
            </button>
          )}
          <Modal
            isOpen={plottedCoursesOpener !== null}
            onClose={() => setPlottedCoursesOpener(null)}
            returnFocusTo={plottedCoursesOpener}
            title="Already plotted courses"
            appearance="workflow"
            size="wide"
            icon={<ListOrdered className="h-5 w-5" />}
            closeLabel="Close already plotted courses"
          >
            {plottedSections.length > 0 ? (
              <ul className="divide-y divide-slate-100">
                {plottedSections.map((section) => (
                  <li key={section.section_id} className="grid gap-1 px-4 py-2 text-xs text-slate-700 sm:grid-cols-[8rem_minmax(0,1fr)] sm:px-5">
                    <strong>{section.section_name}</strong>
                    <div className="flex flex-wrap gap-1.5">
                      {section.existing_course_ids.map((id) => {
                        const course = coursesById.get(id);
                        return <PlottedCourseBadge key={id} code={course?.code ?? id} category={course?.category} />;
                      })}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p role="status" className="px-4 py-3 text-sm text-slate-700 sm:px-5">
                {generationScope
                  ? "No courses are plotted in the selected sections."
                  : blockedReason ?? "Checking plotted courses..."}
              </p>
            )}
          </Modal>
          {onRetryScope && (
            <button type="button" className="scheduler-dialog-button self-start" onClick={onRetryScope}>Retry plotted course check</button>
          )}

          {/* The blocked reason explains the disabled Generate button, so it always stays visible. */}
          {blockedReason ? (
            <p
              role="alert"
              className="shrink-0 rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-800"
            >
              {blockedReason}
            </p>
          ) : (
            <SchedulingConditions conditions={conditions} className="shrink-0" />
          )}

          <div className="grid min-w-0 gap-2.5 lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-start xl:grid-cols-[minmax(0,1fr)_21rem]">
            <Panel
              icon={BookOpen}
              title="Course plan"
              meta={`${plannedCourses.length} course${plannedCourses.length === 1 ? "" : "s"}`}
            >
              <DataTable
                table={planTable}
                variant="embedded"
                density="compact"
                ariaLabel="Course plan"
                scrollClassName="overflow-x-auto"
                emptyState={<p className="text-xs font-semibold text-slate-500">No courses are eligible for generation.</p>}
              />
            </Panel>

            <Panel
              icon={ShieldCheck}
              title="Rules applied"
              meta={`${activeRules.length} rule${activeRules.length === 1 ? "" : "s"}`}
            >
              <RuleGroup
                title="Always enforced"
                rules={coreRules}
                tone="text-emerald-600"
                empty="No engine rules are listed."
              />
              <div className="border-t border-slate-200">
                <RuleGroup
                  title="Course-specific, from your setup"
                  rules={setupRules}
                  tone="text-[#4e0a10]"
                  empty="No course rules were set in Setup."
                />
              </div>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
