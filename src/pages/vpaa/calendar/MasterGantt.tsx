import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type DragEvent } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Clock, MapPin, User } from 'lucide-react';
import { formatTime12h } from '../../../lib/timeGrid';
import { scheduleLocationLabel } from '../../../lib/scheduleLocation';
import {
  buildTicks,
  CALENDAR_DAYS,
  courseCodeOf,
  dateDayIndex,
  instructorNameOf,
  minutesToLabel,
  percentOf,
  sessionTypeOf,
  toMinutes,
  type CalendarSchedule,
  type GanttBlock,
  type GanttDay,
  type GroupBy,
  type OverlapEntry,
  type StandardHours,
  type TimeWindow,
} from './ganttLayout';
import { departmentTone } from './departmentPalette';
import GanttHoverCard from './GanttHoverCard';
import DepartmentLogo from '../../../components/ui/DepartmentLogo';
import { LAB_PATTERN, OFF_HOURS_PATTERN, ZOOM_PX_PER_HOUR, overlapSummary, type Density, type ZoomLevel } from './ganttPresentation';

const LANE_HEIGHT: Record<Density, number> = { comfortable: 66, compact: 44 };
const NARROW_BLOCK_PX = 88;
const ROW_PADDING = 4;
const AXIS_HEIGHT = 44;
const DAY_HEADER_HEIGHT = 40;
/** The system header's maroon gradient (index.css), so the sticky corner cell matches the axis behind it. */
const HEADER_GRADIENT = 'bg-wicars-header-v';

export interface MasterGanttHandle {
  scrollToNow: () => void;
}

interface MasterGanttProps {
  days: GanttDay[];
  timeWindow: TimeWindow;
  standardHours: StandardHours;
  groupBy: GroupBy;
  zoom: ZoomLevel;
  density: Density;
  overlaps: ReadonlyMap<number, OverlapEntry[]>;
  collapsedDays: ReadonlySet<number>;
  onToggleDay: (dayIndex: number) => void;
  onSelect: (schedule: CalendarSchedule) => void;
  now: Date;
  className?: string;
  fillHeight?: boolean;
  lockHorizontalScroll?: boolean;
  reservations?: readonly GanttReservation[];
  highlightAssigned?: boolean;
  selectedId?: number | null;
  placementEditor?: GanttPlacementEditor;
}

export interface GanttPlacementEditor {
  enabled: boolean;
  canPlace?: (schedule: CalendarSchedule, day: string, start: number, end: number, roomId: number | null) => boolean;
  onMove: (schedule: CalendarSchedule, day: string, start: number, roomId: number | null) => void;
}

export interface GanttReservation {
  dayIndex: number;
  start: number;
  end: number;
  label: string;
}

interface HoverState {
  schedule: CalendarSchedule;
  rect: DOMRect;
}

const ASSIGNED_TONE = {
  block: 'bg-emerald-50 border-emerald-300 text-emerald-950 hover:bg-emerald-100',
  accent: 'bg-emerald-600',
};

const MasterGantt = forwardRef<MasterGanttHandle, MasterGanttProps>(function MasterGantt(
  { days, timeWindow, standardHours, groupBy, zoom, density, overlaps, collapsedDays, onToggleDay, onSelect, now, className = '', fillHeight = false, lockHorizontalScroll = false, reservations, highlightAssigned = false, selectedId = null, placementEditor },
  ref,
) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const dayRefs = useRef(new Map<number, HTMLElement>());
  const [hover, setHover] = useState<HoverState | null>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const dragged = useRef<{ schedule: CalendarSchedule; offset: number } | null>(null);
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<{ key: string; start: number; end: number; valid: boolean } | null>(null);
  const hoveredSchedule = hover ? days.flatMap((day) => day.rows.flatMap((row) => row.blocks))
    .find((block) => block.schedule.id === hover.schedule.id)?.schedule : null;

  useEffect(() => {
    const container = scrollRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setViewportWidth(entry.contentRect.width));
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const labelWidth = viewportWidth > 0 && viewportWidth < 600 ? 112 : groupBy === 'none' ? 148 : 180;
  const hours = (timeWindow.end - timeWindow.start) / 60;
  const timelineMinWidth = zoom === 'fit' ? 0 : Math.ceil(hours * ZOOM_PX_PER_HOUR[zoom]);
  const trackWidth = viewportWidth > 0
    ? Math.max(1, timelineMinWidth, viewportWidth - labelWidth)
    : hours * ZOOM_PX_PER_HOUR[zoom];
  const pixelsPerHour = trackWidth / hours;
  const tickStep = Math.max(1, Math.ceil(58 / (pixelsPerHour * 1.5))) * 90;
  const laneHeight = LANE_HEIGHT[density];

  const hourTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let minute = timeWindow.start; minute <= timeWindow.end; minute += tickStep) ticks.push(minute);
    return ticks;
  }, [timeWindow, tickStep]);

  const minorTicks = useMemo(
    () => (pixelsPerHour >= 120 ? buildTicks(timeWindow, standardHours.slotMinutes).filter((minute) => (minute - timeWindow.start) % tickStep !== 0) : []),
    [timeWindow, standardHours.slotMinutes, pixelsPerHour, tickStep],
  );

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const todayIndex = dateDayIndex(now);
  const nowInWindow = nowMinutes >= timeWindow.start && nowMinutes <= timeWindow.end;

  useImperativeHandle(ref, () => ({
    scrollToNow: () => {
      const container = scrollRef.current;
      if (!container) return;
      const trackWidth = container.scrollWidth - labelWidth;
      const clamped = Math.min(Math.max(nowMinutes, timeWindow.start), timeWindow.end);
      const x = labelWidth + (percentOf(clamped, timeWindow) / 100) * trackWidth;
      const today = dayRefs.current.get(todayIndex);
      container.scrollTo({
        left: Math.max(0, x - labelWidth - (container.clientWidth - labelWidth) / 2),
        top: today ? Math.max(0, today.offsetTop - AXIS_HEIGHT) : container.scrollTop,
        behavior: 'smooth',
      });
    },
  }), [labelWidth, nowMinutes, todayIndex, timeWindow]);

  const span = (from: number, to: number): CSSProperties => ({
    left: `${percentOf(from, timeWindow)}%`,
    width: `${percentOf(to, timeWindow) - percentOf(from, timeWindow)}%`,
  });

  const endDrag = () => {
    dragged.current = null;
    setDraggingId(null);
    setDropTarget(null);
  };

  const dropHandlers = (dayIndex: number, rowKey: string) => {
    if (!placementEditor?.enabled) return {};
    const key = `${dayIndex}:${rowKey}`;
    const target = (event: DragEvent<HTMLDivElement>) => {
      const source = dragged.current;
      const rect = event.currentTarget.getBoundingClientRect();
      if (!source || rect.width <= 0) return null;
      const { schedule, offset } = source;
      const duration = (toMinutes(schedule.end_time) ?? 0) - (toMinutes(schedule.start_time) ?? 0);
      const slot = standardHours.slotMinutes;
      const minute = timeWindow.start + ((event.clientX - rect.left) / rect.width) * (timeWindow.end - timeWindow.start) - offset;
      const start = standardHours.opening + Math.round((minute - standardHours.opening) / slot) * slot;
      const end = start + duration;
      const roomMatch = /^room:(\d+)$/.exec(rowKey);
      const roomId = roomMatch ? Number(roomMatch[1]) : schedule.room_id ?? null;
      const compatible = roomMatch ? (schedule.mode ?? 'on-site') === 'on-site'
        : rowKey === 'all' || rowKey === 'day-track' || rowKey === `mode:${schedule.mode}`
          || (rowKey === 'room:none' && schedule.room_id == null && schedule.mode !== 'online' && schedule.mode !== 'field');
      const valid = compatible && duration > 0 && start >= standardHours.opening && end <= standardHours.closing
        && placementEditor.canPlace?.(schedule, CALENDAR_DAYS[dayIndex], start, end, roomId) !== false;
      return { key, start, end, valid, schedule, roomId };
    };
    return {
      onDragOver: (event: DragEvent<HTMLDivElement>) => {
        const proposed = target(event);
        if (!proposed) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = proposed.valid ? 'move' : 'none';
        setDropTarget((current) => current?.key === key && current.start === proposed.start
          && current.end === proposed.end && current.valid === proposed.valid ? current : proposed);
      },
      onDragLeave: (event: DragEvent<HTMLDivElement>) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setDropTarget((current) => current?.key === key ? null : current);
      },
      onDrop: (event: DragEvent<HTMLDivElement>) => {
        const proposed = target(event);
        if (!proposed) return;
        event.preventDefault();
        endDrag();
        if (proposed.valid) placementEditor.onMove(proposed.schedule, CALENDAR_DAYS[dayIndex], proposed.start, proposed.roomId);
      },
    };
  };

  const placementMarker = (key: string) => dropTarget?.key === key && (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-y-0 z-20 overflow-hidden rounded border px-1 text-[10px] font-bold ${dropTarget.valid ? 'border-emerald-500 bg-emerald-100/90 text-emerald-900' : 'border-red-500 bg-red-100/90 text-red-900'}`}
      style={dropTarget.valid ? span(dropTarget.start, dropTarget.end) : { left: 0, width: '100%' }}
    >
      {dropTarget.valid ? minutesToLabel(dropTarget.start) : 'Unavailable drop target'}
    </div>
  );

  const trackBackdrop = (isToday: boolean) => (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      {timeWindow.start < standardHours.opening && <div className="absolute inset-y-0" style={{ ...span(timeWindow.start, standardHours.opening), ...OFF_HOURS_PATTERN }} />}
      {timeWindow.end > standardHours.closing && <div className="absolute inset-y-0" style={{ ...span(standardHours.closing, timeWindow.end), ...OFF_HOURS_PATTERN }} />}
      {minorTicks.map((minute) => (
        <div key={`m${minute}`} className="absolute inset-y-0 border-l border-dashed border-border/40" style={{ left: `${percentOf(minute, timeWindow)}%` }} />
      ))}
      {hourTicks.map((minute) => (
        <div key={`h${minute}`} className="absolute inset-y-0 border-l border-border/60" style={{ left: `${percentOf(minute, timeWindow)}%` }} />
      ))}
      {isToday && nowInWindow && (
        <div className="absolute inset-y-0 z-[15] w-0.5 -translate-x-1/2 bg-primary/70" style={{ left: `${percentOf(nowMinutes, timeWindow)}%` }} />
      )}
    </div>
  );

  const dayReservations = (dayIndex: number) =>
    (reservations ?? []).filter((reservation) => reservation.dayIndex === dayIndex
      && reservation.end > timeWindow.start && reservation.start < timeWindow.end);

  const densityStrip = (day: GanttDay) => {
    const step = standardHours.slotMinutes > 0 ? standardHours.slotMinutes : 30;
    const buckets = buildTicks({ start: timeWindow.start, end: timeWindow.end - step }, step).map((from) => {
      const to = from + step;
      let active = 0;
      for (const row of day.rows) for (const block of row.blocks) if (block.start < to && block.end > from) active++;
      return { from, to, active };
    });
    const peak = Math.max(1, ...buckets.map((bucket) => bucket.active));
    return (
      <div className="absolute inset-x-0 bottom-1.5 top-1.5" aria-hidden="true">
        {buckets.map((bucket) => bucket.active > 0 && (
          <div
            key={bucket.from}
            className="absolute bottom-0 rounded-t-sm bg-primary"
            title={`${minutesToLabel(bucket.from)}: ${bucket.active} ${bucket.active === 1 ? 'class' : 'classes'} in session`}
            style={{ ...span(bucket.from, bucket.to), height: `${Math.max(12, (bucket.active / peak) * 100)}%`, opacity: 0.18 + (bucket.active / peak) * 0.55 }}
          />
        ))}
      </div>
    );
  };

  const renderBlock = (block: GanttBlock) => {
    const { schedule } = block;
    const departmentColour = departmentTone(schedule.department?.department_code, schedule.department?.department_name);
    const hasInstructor = Boolean(instructorNameOf(schedule));
    const tone = highlightAssigned && hasInstructor ? ASSIGNED_TONE : departmentColour;
    const isLab = sessionTypeOf(schedule) === 'laboratory';
    const overlapEntries = overlaps.get(schedule.id);
    const code = courseCodeOf(schedule);
    const section = schedule.section?.section_name ?? 'No section';
    const location = scheduleLocationLabel(schedule.mode, schedule.room?.room_code);
    const instructor = instructorNameOf(schedule) || 'Unassigned';
    const time = `${formatTime12h(schedule.start_time)} – ${formatTime12h(schedule.end_time)}`;
    const mode = (schedule.mode ?? 'on-site').toLowerCase();
    const isNarrow = ((block.end - block.start) / 60) * pixelsPerHour < NARROW_BLOCK_PX;
    const isSelected = selectedId === schedule.id;
    // One ring at a time: the selected class outranks its overlap warning,
    // which stays visible through the alert icon.
    const stateRing = isSelected ? 'z-[13] ring-2 ring-primary ring-offset-2' : overlapEntries ? 'ring-2 ring-red-500/80' : '';
    const unassignedEdge = !hasInstructor && !highlightAssigned ? 'border-dashed !border-accent' : '';

    return (
      <button
        key={schedule.id}
        type="button"
        onClick={() => onSelect(schedule)}
        draggable={placementEditor ? placementEditor.enabled : undefined}
        onDragStart={placementEditor?.enabled ? (event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const grip = rect.width > 0 ? Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) : 0;
          dragged.current = { schedule, offset: grip * (block.end - block.start) };
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', String(schedule.id));
          setHover(null);
          setDraggingId(schedule.id);
        } : undefined}
        onDragEnd={placementEditor ? endDrag : undefined}
        onMouseEnter={(event) => { if (!dragged.current) setHover({ schedule, rect: event.currentTarget.getBoundingClientRect() }); }}
        onMouseLeave={() => setHover(null)}
        onFocus={(event) => setHover({ schedule, rect: event.currentTarget.getBoundingClientRect() })}
        onBlur={() => setHover(null)}
        aria-label={`${code} ${isLab ? 'laboratory' : 'lecture'}, ${section}, ${time}, ${location}, ${instructor}${overlapEntries ? `. ${overlapSummary(overlapEntries)}` : ''}`}
        data-schedule-id={schedule.id}
        data-session-type={isLab ? 'laboratory' : 'lecture'}
        data-selected={isSelected || undefined}
        className={`group absolute z-10 flex overflow-hidden rounded-md border text-left transition-colors hover:z-[12] focus:z-[12] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${tone.block} ${unassignedEdge} ${stateRing} ${placementEditor?.enabled ? 'cursor-grab active:cursor-grabbing' : ''} ${draggingId === schedule.id ? 'opacity-45' : ''}`}
        style={{
          ...span(block.start, block.end),
          top: ROW_PADDING + block.lane * laneHeight + 2,
          height: laneHeight - 4,
          ...(isLab ? LAB_PATTERN : null),
        }}
      >
        <span className={`w-[3px] shrink-0 ${tone.accent}`} aria-hidden="true" />
        <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 px-2 py-1">
          <span className="flex min-w-0 items-center gap-1 overflow-hidden">
            <DepartmentLogo name={schedule.department?.department_name || schedule.department?.department_code || 'Department'} logo={schedule.department?.logo} className="h-4 w-4" iconSize={10} />
            <strong className="max-w-[calc(100%_-_1.25rem)] shrink-0 truncate text-xs font-bold leading-tight">{code}</strong>
            {!isNarrow && (
              <span className={`shrink-0 rounded-full px-1.5 text-[9px] font-semibold leading-[14px] ${isLab ? 'bg-text/80 text-white' : 'bg-white/80 text-muted ring-1 ring-inset ring-black/10'}`}>
                {isLab ? 'Lab' : 'Lec'}
              </span>
            )}
            {!isNarrow && mode !== 'on-site' && (
              <span className="shrink-0 rounded-full bg-accent/20 px-1.5 text-[9px] font-semibold leading-[14px] text-stage-warnText">{mode === 'online' ? 'Online' : 'Field'}</span>
            )}
            {overlapEntries && <AlertTriangle className="h-3 w-3 shrink-0 text-red-600" aria-hidden="true" />}
          </span>
          <span className="truncate text-[11px] font-medium leading-tight opacity-80">
            {section}{density === 'compact' ? ` · ${location}` : ''}
          </span>
          {density === 'comfortable' && (
            <span className="flex min-w-0 items-center gap-2 text-[10px] font-medium leading-tight">
              <span className="flex min-w-0 shrink-0 items-center gap-0.5 opacity-75"><MapPin className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />{location}</span>
              <span className={`flex min-w-0 items-center gap-0.5 ${hasInstructor ? 'opacity-75' : 'font-semibold text-stage-warnText'}`}><User className="h-2.5 w-2.5 shrink-0" aria-hidden="true" /><span className="truncate">{instructor}</span></span>
            </span>
          )}
        </span>
      </button>
    );
  };

  const gridStyle: CSSProperties = { gridTemplateColumns: `${labelWidth}px minmax(${timelineMinWidth}px, 1fr)` };

  return (
    <>
      <div
        ref={scrollRef}
        onScroll={() => { if (hover) setHover(null); }}
        role="region"
        aria-label="Master calendar timeline"
        className={`relative rounded-lg border border-border bg-white print:h-auto print:min-h-0 print:max-h-none print:overflow-visible ${lockHorizontalScroll || zoom === 'fit' ? 'overflow-y-auto overflow-x-hidden' : 'overflow-auto'} ${className}`}
      >
        <div className={fillHeight ? 'flex min-h-full flex-col [&>section]:shrink-0' : undefined}>
        <div className={`sticky top-0 z-40 grid shrink-0 border-b border-[#c9952a]/30 text-white ${HEADER_GRADIENT}`} style={{ ...gridStyle, height: AXIS_HEIGHT }}>
          <div className={`sticky left-0 z-10 flex items-center gap-1.5 border-r border-[#c9952a]/25 px-3 text-[11px] font-semibold text-white ${HEADER_GRADIENT}`}>
            <Clock className="h-3.5 w-3.5 text-[#C9952A]" aria-hidden="true" />
            {groupBy === 'none' ? 'Day / Time' : 'Day / Group'}
          </div>
          <div className="relative">
            {hourTicks.map((minute) => {
              const left = percentOf(minute, timeWindow);
              const align = left >= 99 ? '-translate-x-full pr-1' : left <= 1 ? 'pl-1' : '-translate-x-1/2';
              return (
                <span key={minute} className={`absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-[11px] font-medium tabular-nums ${align}`} style={{ left: `${left}%` }}>
                  {minutesToLabel(minute)}
                </span>
              );
            })}
            {nowInWindow && days.some((day) => day.dayIndex === todayIndex) && (
              <span
                className="absolute bottom-0 z-10 -translate-x-1/2 rounded-t bg-[#C9952A] px-1.5 text-[10px] font-semibold leading-4 text-[#36060b]"
                style={{ left: `${percentOf(nowMinutes, timeWindow)}%` }}
              >
                Now
              </span>
            )}
          </div>
        </div>

        {days.map((day) => {
          const isToday = day.dayIndex === todayIndex;
          const isCollapsed = collapsedDays.has(day.dayIndex);
          const labCount = day.rows.reduce(
            (sum, row) => sum + row.blocks.filter((block) => sessionTypeOf(block.schedule) === 'laboratory').length,
            0,
          );

          return (
            <section
              key={day.dayIndex}
              ref={(node) => { if (node) dayRefs.current.set(day.dayIndex, node); else dayRefs.current.delete(day.dayIndex); }}
              aria-label={`${day.name}, ${day.count} ${day.count === 1 ? 'class' : 'classes'}`}
              className={`border-border ${fillHeight && day === days[days.length - 1] ? '' : 'border-b last:border-b-0'}`}
            >
              <div className="sticky z-30 grid border-b border-border/70 bg-parchment" style={{ ...gridStyle, top: AXIS_HEIGHT, height: DAY_HEADER_HEIGHT }}>
                <button
                  type="button"
                  onClick={() => onToggleDay(day.dayIndex)}
                  aria-expanded={!isCollapsed}
                  className={`sticky left-0 z-10 flex items-center gap-1.5 border-r border-border/70 px-2.5 text-left transition-colors hover:bg-[#efe9e2] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${isToday ? 'bg-[#f5eced]' : 'bg-parchment'}`}
                >
                  {isCollapsed ? <ChevronRight className="h-4 w-4 shrink-0 text-muted/70" /> : <ChevronDown className="h-4 w-4 shrink-0 text-muted/70" />}
                  <span className="flex min-w-0 flex-col leading-tight">
                    <span className={`truncate text-[13px] font-semibold ${isToday ? 'text-primary' : 'text-text'}`}>{day.name}</span>
                    <span className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap">
                      <span
                        className="text-[11px] font-medium tabular-nums text-muted"
                        title={`${day.count - labCount} lecture, ${labCount} laboratory`}
                      >
                        {day.count} {day.count === 1 ? 'class' : 'classes'}
                      </span>
                      {isToday && <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold leading-4 text-white">Today</span>}
                    </span>
                  </span>
                </button>
                <div className="relative" {...dropHandlers(day.dayIndex, 'all')}>
                  {dayReservations(day.dayIndex).map((reservation, index) => (
                    <div
                      key={`reservation-${reservation.start}-${index}`}
                      title={`${reservation.label} · ${minutesToLabel(reservation.start)} - ${minutesToLabel(reservation.end)}`}
                      className="absolute bottom-1 top-1 flex items-center overflow-hidden rounded-md border border-dashed border-accent bg-accent/10 px-2"
                      style={span(Math.max(reservation.start, timeWindow.start), Math.min(reservation.end, timeWindow.end))}
                    >
                      <span className="truncate text-[11px] font-semibold text-stage-warnText">{reservation.label}</span>
                    </div>
                  ))}
                  {day.count > 0
                    ? densityStrip(day)
                    : dayReservations(day.dayIndex).length === 0 && <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-muted">No classes in view</span>}
                  {placementMarker(`${day.dayIndex}:all`)}
                </div>
              </div>

              {!isCollapsed && day.rows.length > 0 && (
                <div className="grid" style={gridStyle}>
                  <div className="sticky left-0 z-20 border-r border-border/70 bg-white">
                    {day.rows.map((row) => (
                      <div
                        key={row.key}
                        className="flex items-center gap-1.5 border-b border-border/40 px-3 last:border-b-0"
                        style={{ height: row.laneCount * laneHeight + ROW_PADDING * 2 }}
                      >
                        {groupBy === 'none' ? (
                          <span className="text-[11px] font-medium text-muted">
                            {row.laneCount > 1 ? `Up to ${row.laneCount} at once` : 'Classes'}
                          </span>
                        ) : (
                          <>
                            <span className={`truncate text-xs font-semibold ${row.isPlaceholder ? 'font-medium text-muted' : 'text-text'}`} title={row.label}>{row.label}</span>
                            <span className="ml-auto shrink-0 rounded-full bg-parchment px-1.5 text-[11px] font-medium tabular-nums leading-[18px] text-muted">{row.blocks.length}</span>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="relative">
                    {trackBackdrop(isToday)}
                    {day.rows.map((row) => (
                      <div
                        key={row.key}
                        data-row-key={row.key}
                        {...dropHandlers(day.dayIndex, groupBy === 'none' ? 'day-track' : row.key)}
                        className="relative border-b border-border/40 last:border-b-0"
                        style={{ height: row.laneCount * laneHeight + ROW_PADDING * 2 }}
                      >
                        {row.blocks.map(renderBlock)}
                        {placementMarker(`${day.dayIndex}:${groupBy === 'none' ? 'day-track' : row.key}`)}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          );
        })}
        {fillHeight && (
          <div aria-hidden="true" className="grid flex-1" style={gridStyle}>
            <div className="sticky left-0 z-20 border-r border-border/70 bg-white" />
            <div className="relative">
              {trackBackdrop(days.length === 1 && days[0].dayIndex === todayIndex && !collapsedDays.has(todayIndex))}
            </div>
          </div>
        )}
        </div>
      </div>

      {hover && hoveredSchedule && <GanttHoverCard schedule={hoveredSchedule} anchor={hover.rect} overlap={overlapSummary(overlaps.get(hoveredSchedule.id))} />}
    </>
  );
});

export default MasterGantt;
