import { formatTime12h } from '../../lib/timeGrid';

export interface SchedulePlacement {
  day: string;
  start_time: string;
  end_time: string;
  room_id: number | null;
  room_name?: string | null;
}

export interface SchedulePlacementChange {
  schedule_id: number;
  course_code: string | null;
  section_name: string | null;
  before: SchedulePlacement;
  after: SchedulePlacement;
}

export default function SchedulePlacementComparison({ changes }: { changes: readonly SchedulePlacementChange[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className="w-full text-left text-xs text-slate-700" aria-label="Class placement changes">
        <thead className="bg-slate-50 text-slate-800">
          <tr>{['Class', 'Before', 'After'].map((label) => <th key={label} scope="col" className="px-3 py-2">{label}</th>)}</tr>
        </thead>
        <tbody>
          {changes.map(({ schedule_id, course_code, section_name, before, after }) => (
            <tr key={schedule_id} className="border-t border-slate-100 align-top">
              <th scope="row" className="px-3 py-2">{course_code ?? `Class #${schedule_id}`}<span className="block font-normal">{section_name}</span></th>
              {[before, after].map((placement, index) => (
                <td key={index} className="min-w-[8rem] px-3 py-2">
                  {placement.day}<br />
                  {formatTime12h(placement.start_time)} – {formatTime12h(placement.end_time)}<br />
                  {placement.room_name || (placement.room_id ? `Room #${placement.room_id}` : '—')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
