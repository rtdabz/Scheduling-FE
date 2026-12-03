import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, Clock3, X } from 'lucide-react';
import { minutesOfTime } from '../../lib/availabilityWindows';
import { formatTime12h } from '../../lib/timeGrid';
import { ModalButton } from '../ui/ModalForm';
import { modalControl } from '../ui/modalStyles';

type Edge = 'start' | 'end';

interface AvailabilityTimePickerProps {
  id: string;
  day: string;
  position: string;
  startTime: string;
  endTime: string;
  openingTime: string;
  closingTime: string;
  errorId?: string;
  onChange: (edge: Edge, time: string) => void;
  onRemove: () => void;
}

const pad = (value: number) => String(value).padStart(2, '0');
const clockTime = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const hourLabel = (hour: number) => `${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}`;
const range = (start: number, end: number) => Array.from({ length: end - start + 1 }, (_, index) => start + index);
const displayTime = (time: string) => {
  const formatted = formatTime12h(time);
  const seconds = time.split(':')[2];
  return seconds ? formatted.replace(' ', `:${seconds} `) : formatted;
};

function TimeChoices({ label, options, selected, format, onSelect }: {
  label: string;
  options: number[];
  selected: number;
  format: (option: number) => string;
  onSelect: (option: number) => void;
}) {
  const id = useId();
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = listRef.current;
    const option = document.getElementById(`${id}-${selected}`);
    if (!list || !option) return;
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    const bottom = option.offsetTop + option.offsetHeight;
    if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [id, selected]);

  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = options.indexOf(selected);
    const last = options.length - 1;
    const positions: Partial<Record<string, number>> = {
      ArrowDown: Math.min(index + 1, last),
      ArrowUp: Math.max(index - 1, 0),
      Home: 0,
      End: last,
    };
    const next = positions[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onSelect(options[next]);
  };

  return (
    <div className="min-w-0 p-2">
      <span id={`${id}-label`} className="block px-2 pb-1.5 text-xs font-semibold text-slate-600">{label}</span>
      <div
        ref={listRef}
        role="listbox"
        tabIndex={0}
        aria-labelledby={`${id}-label`}
        aria-activedescendant={`${id}-${selected}`}
        onKeyDown={navigate}
        className="relative h-[clamp(4rem,calc(100dvh-19rem),10rem)] space-y-0.5 overflow-y-auto overscroll-contain rounded-md pr-1 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#C9952A]/60"
      >
        {options.map(option => (
          <div
            key={option}
            id={`${id}-${option}`}
            role="option"
            aria-selected={option === selected}
            onMouseDown={event => event.preventDefault()}
            onClick={() => onSelect(option)}
            className={`flex min-h-9 cursor-pointer items-center justify-between gap-1 rounded-md px-2 py-1.5 text-sm tabular-nums ${
              option === selected ? 'bg-[#F6ECEC] font-semibold text-[#4e0a10]' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            {format(option)}
            {option === selected && <Check aria-hidden="true" size={14} className="shrink-0" />}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function AvailabilityTimePicker({
  id, day, position, startTime, endTime, openingTime, closingTime, errorId, onChange, onRemove,
}: AvailabilityTimePickerProps) {
  const [picker, setPicker] = useState<{ edge: Edge; minutes: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const activeEdge = picker?.edge;
  const opening = minutesOfTime(openingTime);
  const closing = minutesOfTime(closingTime);
  const withinOperatingHours = (minutes: number) => Math.max(opening, Math.min(closing, minutes));
  const label = (edge: Edge) => `${day} window ${edge}${position}`;
  const value = (edge: Edge) => edge === 'start' ? startTime : endTime;

  useEffect(() => {
    if (!activeEdge) return;
    const panel = panelRef.current;
    panel?.scrollIntoView?.({ block: 'nearest' });
    panel?.querySelector<HTMLElement>('[role="listbox"]')?.focus({ preventScroll: true });
    const dismiss = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setPicker(null);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [activeEdge]);

  const close = (edge: Edge) => {
    setPicker(null);
    document.getElementById(`${id}-${edge}`)?.focus({ preventScroll: true });
  };
  const pickTime = (edge: Edge, minutes: number) => {
    const chosen = clockTime(minutes);
    const previous = value(edge);
    // Preserve an exact stored boundary when the user keeps the displayed minute.
    return previous.slice(0, 5) === chosen && previous >= openingTime && previous <= closingTime
      ? previous
      : chosen < openingTime ? openingTime : chosen;
  };
  const apply = () => {
    if (!picker) return;
    const time = pickTime(picker.edge, picker.minutes);
    onChange(picker.edge, time);
    close(picker.edge);
  };

  const hour = picker ? Math.floor(picker.minutes / 60) : 0;
  const minute = picker ? picker.minutes % 60 : 0;

  return (
    <div
      ref={rootRef}
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setPicker(null);
      }}
      onKeyDown={event => {
        if (!picker) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          close(picker.edge);
        } else if (event.key === 'Enter' && (event.target as HTMLElement).getAttribute('role') === 'listbox') {
          event.preventDefault();
          apply();
        }
      }}
    >
      <div className="flex items-end gap-2">
        <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
          {(['start', 'end'] as const).map(edge => {
            const expanded = activeEdge === edge;
            return (
              <div key={edge} className="min-w-0">
                <span className="text-xs font-semibold text-gray-600">{edge === 'start' ? 'Start time' : 'End time'}</span>
                <button
                  id={`${id}-${edge}`}
                  type="button"
                  aria-label={label(edge)}
                  aria-expanded={expanded}
                  aria-controls={expanded ? `${id}-choices` : undefined}
                  aria-invalid={Boolean(errorId) || undefined}
                  aria-describedby={`${id}-${edge}-value${errorId ? ` ${errorId}` : ''}`}
                  onClick={() => expanded ? close(edge) : setPicker({ edge, minutes: withinOperatingHours(minutesOfTime(value(edge))) })}
                  className={`${modalControl(Boolean(errorId))} mt-1 flex min-w-0 cursor-pointer items-center gap-2 text-left tabular-nums hover:border-[#4e0a10]/40 aria-expanded:border-[#4e0a10]/45 aria-expanded:bg-[#FCF7F7]`}
                >
                  <Clock3 aria-hidden="true" size={15} className="shrink-0 text-slate-500" />
                  <span id={`${id}-${edge}-value`} className="min-w-0 flex-1 truncate font-medium">{displayTime(value(edge)) || 'Choose time'}</span>
                  <ChevronDown aria-hidden="true" size={15} className={`shrink-0 text-slate-500 transition-transform ${expanded ? 'rotate-180' : ''}`} />
                </button>
              </div>
            );
          })}
        </div>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${day} window${position}`}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-red-50 hover:text-red-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400 cursor-pointer"
        >
          <X aria-hidden="true" size={15} />
        </button>
      </div>
      {picker && (
        <div
          ref={panelRef}
          id={`${id}-choices`}
          role="group"
          aria-label={`Pick ${label(picker.edge)}`}
          className="mt-2 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
        >
          <div className="grid grid-cols-2 divide-x divide-slate-100">
            <TimeChoices
              label="Hour"
              options={range(Math.floor(opening / 60), Math.floor(closing / 60))}
              selected={hour}
              format={hourLabel}
              onSelect={nextHour => setPicker({ ...picker, minutes: withinOperatingHours(nextHour * 60 + minute) })}
            />
            <TimeChoices
              label="Minute"
              options={range(Math.max(0, opening - hour * 60), Math.min(59, closing - hour * 60))}
              selected={minute}
              format={pad}
              onSelect={nextMinute => setPicker({ ...picker, minutes: hour * 60 + nextMinute })}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50 px-3 py-2">
            <span className="text-sm font-semibold tabular-nums text-[#4e0a10]">{displayTime(pickTime(picker.edge, picker.minutes))}</span>
            <ModalButton variant="primary" className="!h-8 !px-3 !text-xs" onClick={apply}>Set time</ModalButton>
          </div>
        </div>
      )}
    </div>
  );
}
