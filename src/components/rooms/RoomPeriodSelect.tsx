import { fullSemesterLabel } from '../../lib/semesterLabel';

export default function RoomPeriodSelect({ periods, value, onChange }: {
  periods: { id: number; academic_year: string; semester: string }[];
  value: number | null;
  onChange: (id: number | null) => void;
}) {
  return (
    <label className="block text-sm font-semibold text-slate-700">
      Academic period
      <select
        className="mt-1 block w-full max-w-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        value={value ?? ''}
        onChange={event => onChange(Number(event.target.value) || null)}
      >
        <option value="">Select an academic period</option>
        {periods.map(period => <option key={period.id} value={period.id}>{fullSemesterLabel(period)}</option>)}
      </select>
    </label>
  );
}
