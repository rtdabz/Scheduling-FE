import { COURSE_CATEGORY_LABELS } from "../../../../components/curriculum/courseCategoryStyles";
import { TIMETABLE_SWATCH } from "../../../../components/scheduling/timetableStyles";
import type { CourseCategory } from "../types";

export default function PlottedCourseBadge({ code, category }: {
  code: string | number;
  category?: CourseCategory;
}) {
  const label = category ? COURSE_CATEGORY_LABELS[category] : undefined;
  const tone = category ? TIMETABLE_SWATCH[category] : "border-slate-200 bg-slate-50";

  return (
    <span title={label} className={`inline-flex items-center rounded-md border px-2 py-0.5 font-medium ${tone}`}>
      {code}
      {label && <span className="sr-only"> ({label})</span>}
    </span>
  );
}
