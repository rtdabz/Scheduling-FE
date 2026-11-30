import { employmentLabel, type EmploymentType } from "./employmentLabel";

export default function EmploymentBadge({ type, className = "" }: { type: EmploymentType; className?: string }) {
  const label = employmentLabel(type);
  if (!label) return null;

  return (
    <span
      className={`inline-flex shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
        type === "part-time"
          ? "border-amber-200 bg-amber-50 text-amber-800"
          : "border-sky-200 bg-sky-50 text-sky-800"
      } ${className}`}
    >
      {label}
    </span>
  );
}
