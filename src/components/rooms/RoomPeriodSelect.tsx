import { useId } from 'react';
import { fullSemesterLabel } from '../../lib/semesterLabel';
import { modalControl, modalHint } from '../ui/modalStyles';

export default function RoomPeriodSelect({
  periods,
  value,
  onChange,
  hint,
  placeholder = 'Select an academic period',
  emptyLabel = 'No past academic periods available',
  disabled = false,
  className = '',
}: {
  periods: { id: number; academic_year: string; semester: string }[];
  value: number | null;
  onChange: (id: number | null) => void;
  hint?: string;
  placeholder?: string;
  emptyLabel?: string;
  disabled?: boolean;
  className?: string;
}) {
  const selectId = useId();
  const hintId = useId();
  const needsSelection = !disabled && periods.length > 0 && value === null;

  return (
    <div className={className}>
      <label htmlFor={selectId} className="block text-sm font-semibold text-slate-700">
        Academic period
      </label>
      <select
        id={selectId}
        disabled={disabled}
        aria-describedby={hint ? hintId : undefined}
        className={`${modalControl()} mt-1.5 sm:w-72 ${
          needsSelection ? 'border-[#C9952A]/70 bg-amber-50/35' : ''
        }`}
        value={value ?? ''}
        onChange={(event) => onChange(Number(event.target.value) || null)}
      >
        <option value="">{periods.length === 0 ? emptyLabel : placeholder}</option>
        {periods.map((period) => (
          <option key={period.id} value={period.id}>
            {fullSemesterLabel(period)}
          </option>
        ))}
      </select>
      {hint && (
        <p id={hintId} className={modalHint}>
          {hint}
        </p>
      )}
    </div>
  );
}
