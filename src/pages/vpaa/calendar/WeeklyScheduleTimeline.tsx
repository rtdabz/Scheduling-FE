import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Clock, Maximize2, Minimize2, Printer, RotateCcw, Rows3 } from 'lucide-react';
import SearchInput from '../../../components/ui/SearchInput';
import Skeleton from '../../../components/ui/Skeleton';
import { academicYearLabel, semesterLabel, type LabelledSemester } from '../../../lib/semesterLabel';
import MasterGantt, { type GanttPlacementEditor } from './MasterGantt';
import { LAB_PATTERN, OFF_HOURS_PATTERN } from './ganttPresentation';
import { departmentTone } from './departmentPalette';
import {
  CALENDAR_DAYS,
  buildGanttDays,
  buildTimeWindow,
  courseCodeOf,
  courseNameOf,
  instructorNameOf,
  minutesToLabel,
  sessionTypeOf,
  type CalendarSchedule,
  type GroupBy,
  type OverlapEntry,
  type SessionType,
  type StandardHours,
} from './ganttLayout';

const ALL_DAYS = CALENDAR_DAYS.map((_, index) => index);

const GROUP_OPTIONS: { value: GroupBy; label: string }[] = [
  { value: 'none', label: 'Day only' },
  { value: 'room', label: 'Room' },
  { value: 'instructor', label: 'Instructor' },
  { value: 'section', label: 'Section' },
  { value: 'department', label: 'Department' },
];


interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}

function Segmented<T extends string>({ label, value, options, onChange }: SegmentedProps<T>) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center rounded-xl border border-gray-200 bg-gray-100 p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={`selection-indicator whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition-colors ${value === option.value ? 'shadow-xs' : 'text-gray-600 hover:text-gray-900'}`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function ToolButton({ onClick, label, children, className = '' }: {
  onClick: () => void;
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`flex h-9 items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-2.5 text-[11px] font-bold text-gray-600 shadow-xs transition-colors hover:border-gray-300 hover:text-[#5A1220] ${className}`}
    >
      {children}
    </button>
  );
}

interface WeeklyScheduleTimelineProps {
  schedules: readonly CalendarSchedule[];
  scopeSchedules?: readonly CalendarSchedule[];
  overlaps: ReadonlyMap<number, OverlapEntry[]>;
  semester: LabelledSemester | null;
  standardHours: StandardHours;
  isLoading: boolean;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  filterControls?: ReactNode;
  modeFilter?: Omit<SegmentedProps<string>, 'label'>;
  clearScopeFilters?: () => void;
  showRowGrouping?: boolean;
  notices?: ReactNode;
  onPrint?: () => void;
  isPrinting?: boolean;
  onSelect: (schedule: CalendarSchedule) => void;
  detailsOpen: boolean;
  placementEditor?: GanttPlacementEditor;
}

export default function WeeklyScheduleTimeline({
  schedules,
  scopeSchedules = schedules,
  overlaps,
  semester,
  standardHours,
  isLoading,
  searchQuery,
  onSearchChange,
  filterControls,
  modeFilter,
  clearScopeFilters,
  showRowGrouping = false,
  notices,
  onPrint,
  isPrinting,
  onSelect,
  detailsOpen,
  placementEditor,
}: WeeklyScheduleTimelineProps) {
  const [sessionType, setSessionType] = useState<'all' | SessionType>('all');
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  const [groupBy, setGroupBy] = useState<GroupBy>('none');
  const [collapsedDays, setCollapsedDays] = useState<ReadonlySet<number>>(new Set());
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !detailsOpen) setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen, detailsOpen]);

  const filteredSchedules = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return scopeSchedules.filter((item) => {
      if (sessionType !== 'all' && sessionTypeOf(item) !== sessionType) return false;
      if (!query) return true;
      return [courseCodeOf(item), courseNameOf(item), instructorNameOf(item), item.room?.room_code, item.section?.section_name]
        .some((value) => (value ?? '').toLowerCase().includes(query));
    });
  }, [scopeSchedules, sessionType, searchQuery]);

  const visibleDays = useMemo(() => selectedDay === null ? ALL_DAYS : [selectedDay], [selectedDay]);

  const timeWindow = useMemo(() => buildTimeWindow(standardHours, schedules), [standardHours, schedules]);
  const ganttDays = useMemo(() => buildGanttDays(filteredSchedules, groupBy, visibleDays), [filteredSchedules, groupBy, visibleDays]);

  const visibleSchedules = useMemo(
    () => ganttDays.flatMap((day) => day.rows.flatMap((row) => row.blocks.map((block) => block.schedule))),
    [ganttDays],
  );

  const legendDepartments = useMemo(() => {
    const seen = new Map<string, string>();
    visibleSchedules.forEach((item) => {
      const code = item.department?.department_code?.trim();
      if (code && !seen.has(code)) seen.set(code, item.department?.department_name ?? code);
    });
    return [...seen.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [visibleSchedules]);

  const hasFilters = searchQuery !== '' || Boolean(clearScopeFilters) || sessionType !== 'all' || selectedDay !== null;
  const resetFilters = () => {
    onSearchChange('');
    clearScopeFilters?.();
    setSessionType('all');
    setSelectedDay(null);
  };

  const toggleSet = (set: ReadonlySet<number>, value: number) => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value); else next.add(value);
    return next;
  };

  const standardHoursLabel = `${minutesToLabel(standardHours.opening)} – ${minutesToLabel(standardHours.closing)}`;

  const skeleton = (
    <div className="space-y-2 p-4" aria-busy="true" aria-label="Loading calendar">
      <Skeleton className="h-10 w-full rounded-lg" />
      {[
        ['ml-[4%] w-[18%]', 'ml-[6%] w-[12%]'],
        ['ml-[14%] w-[22%]', 'ml-[3%] w-[16%]'],
        ['ml-[2%] w-[14%]', 'ml-[20%] w-[18%]'],
        ['ml-[24%] w-[16%]', 'ml-[5%] w-[10%]'],
        ['ml-[8%] w-[20%]', 'ml-[10%] w-[14%]'],
      ].map(([first, second], index) => (
        <div key={index} className="space-y-1.5">
          <Skeleton className="h-8 w-full rounded-lg" />
          <div className="flex pl-[140px]">
            <Skeleton className={`h-12 rounded-lg ${first}`} />
            <Skeleton className={`h-12 rounded-lg ${second}`} />
          </div>
        </div>
      ))}
    </div>
  );

  const chartCard = (
    <div
      className={isFullscreen
        ? 'fixed inset-0 z-[1000] flex h-screen w-screen flex-col gap-3 bg-white p-4 font-sans sm:p-5'
        : 'flex min-w-0 flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3 font-sans shadow-sm sm:p-4'}
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-sm font-extrabold text-[#5A1220]">Weekly timeline</h2>
          <span className="text-xs font-medium text-slate-500">
            {semester ? `${semesterLabel(semester.semester)} · ${academicYearLabel(semester.academic_year)}` : isLoading ? 'Loading semester…' : 'Active semester unavailable'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span role="status" className="mr-1 text-xs font-semibold text-slate-500">
            {isLoading ? 'Loading…' : `${visibleSchedules.length} ${visibleSchedules.length === 1 ? 'class' : 'classes'} in view`}
          </span>
          <span className="print:hidden">
            <ToolButton onClick={() => setIsFullscreen((value) => !value)} label={isFullscreen ? 'Exit full screen' : 'Full screen'}>
              {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </ToolButton>
          </span>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <SearchInput
          value={searchQuery}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="Search classes..."
          containerClassName="relative min-w-[180px] flex-1"
          aria-label="Search classes"
          title="Search by course, instructor, room or section"
        />
        {filterControls}
        {showRowGrouping && (
          <label className="flex items-center gap-1.5 text-[11px] font-bold text-gray-500">
            <Rows3 className="h-3.5 w-3.5" aria-hidden="true" />
            Rows
            <select
              value={groupBy}
              onChange={(event) => setGroupBy(event.target.value as GroupBy)}
              className="h-9 cursor-pointer rounded-xl border border-gray-300 bg-white px-2.5 text-xs font-bold text-gray-800 outline-none focus:border-[#5A1220]"
            >
              {GROUP_OPTIONS.filter((option) => !placementEditor || option.value === 'none' || option.value === 'room')
                .map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
        )}
        {onPrint && <button
          type="button"
          onClick={onPrint}
          disabled={isPrinting || isLoading || semester === null}
          title="Print class schedule"
          aria-label="Print calendar"
          className="flex disabled:cursor-wait disabled:opacity-60 h-9 w-28 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-2.5 text-[11px] font-bold text-black-600 shadow-xs transition-colors hover:border-gray-300 hover:text-[#5A1220]"
        >
          <Printer className="h-3.5 w-3.5" />{isPrinting ? 'Preparing…' : 'Print'}
        </button>}
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3 print:hidden">
        {modeFilter && (
          <div className="min-w-0 space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Modes</p>
            <Segmented label="Mode" {...modeFilter} />
          </div>
        )}
        <div className="min-w-0 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Sessions</p>
          <Segmented label="Session type" value={sessionType} onChange={setSessionType} options={[{ value: 'all', label: 'All sessions' }, { value: 'lecture', label: 'Lecture' }, { value: 'laboratory', label: 'Laboratory' }]} />
        </div>
        <span className="flex items-center gap-1 text-[11px] text-slate-500"><Clock className="h-3 w-3" />Standard hours {standardHoursLabel}</span>
        {hasFilters && <ToolButton onClick={resetFilters} label="Clear filters" className="ml-auto shrink-0"><RotateCcw className="h-3.5 w-3.5" />Clear</ToolButton>}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 print:hidden">
        <div role="group" aria-label="Days shown" className="flex flex-wrap items-center gap-1">
          {[null, ...ALL_DAYS].map((day) => {
            const shown = selectedDay === day;
            return (
              <button
                key={day ?? 'all'}
                type="button"
                aria-pressed={shown}
                onClick={() => {
                  setSelectedDay(day);
                  if (day !== null) setCollapsedDays((current) => new Set([...current].filter((value) => value !== day)));
                }}
                className={`selection-indicator h-8 min-w-[2.25rem] rounded-lg px-2 text-[11px] font-bold transition-colors ${shown ? '' : 'bg-slate-100 text-slate-400 hover:bg-slate-200'}`}
              >
                {day === null ? 'All days' : CALENDAR_DAYS[day].slice(0, 3)}
              </button>
            );
          })}
        </div>
      </div>

      {notices}

      {isLoading ? skeleton : (
        <MasterGantt
          days={ganttDays}
          timeWindow={timeWindow}
          standardHours={standardHours}
          groupBy={groupBy}
          zoom="fit"
          density="comfortable"
          overlaps={overlaps}
          collapsedDays={collapsedDays}
          onToggleDay={(day) => setCollapsedDays((current) => toggleSet(current, day))}
          onSelect={onSelect}
          placementEditor={placementEditor}
          now={now}
          className={isFullscreen ? 'min-h-0 flex-1' : 'h-[calc(100dvh-19rem)] min-h-[360px]'}
        />
      )}

      <footer className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] font-semibold text-slate-500">
        <span className="flex items-center gap-1.5">
          <i className="h-3.5 w-6 rounded border border-slate-300 bg-white" />Lecture
        </span>
        <span className="flex items-center gap-1.5">
          <i className="h-3.5 w-6 rounded border border-slate-300 bg-white" style={LAB_PATTERN} />Laboratory
        </span>
        <span className="flex items-center gap-1.5">
          <i className="h-3.5 w-6 rounded border border-slate-300 bg-white ring-2 ring-red-500/70" />Overlap
        </span>
        <span className="flex items-center gap-1.5">
          <i className="h-3.5 w-0.5 bg-red-500" />Now
        </span>
        {(timeWindow.start < standardHours.opening || timeWindow.end > standardHours.closing) && <span className="flex items-center gap-1.5" title="Outside the standard scheduling hours set in Settings">
          <i className="h-3.5 w-6 rounded border border-slate-200" style={OFF_HOURS_PATTERN} />
          Outside {standardHoursLabel}
        </span>}
        <span className="hidden h-4 w-px bg-slate-200 sm:block" aria-hidden="true" />
        {legendDepartments.length ? legendDepartments.map(([code, name]) => (
          <span key={code} className="flex items-center gap-1.5" title={name}>
            <i className={`h-2.5 w-2.5 rounded-full ${departmentTone(code, name).swatch}`} />
            {code}
          </span>
        )) : <span className="italic text-slate-400">No classes in view</span>}
      </footer>
    </div>
  );

  return isFullscreen ? createPortal(chartCard, document.body) : chartCard;
}
