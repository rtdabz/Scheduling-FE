import { resetBlockReason } from "../../../lib/scheduleReset";
import type { ScheduleItem, Section, SectionDoneCandidate } from "./types";

/** List sections with plotted meetings and mark the ones whose meetings are all editable. */
export function buildSectionClearCandidates(
  sections: Section[], schedules: ScheduleItem[], departmentId: number | null, semesterId: number | null,
): SectionDoneCandidate[] {
  if (departmentId === null || semesterId === null) return [];
  const rowsBySection = new Map<string, ScheduleItem[]>();
  for (const schedule of schedules) {
    if (schedule.semesterId !== semesterId) continue;
    const rows = rowsBySection.get(schedule.sectionId) ?? [];
    rows.push(schedule);
    rowsBySection.set(schedule.sectionId, rows);
  }
  return sections
    .filter((section) => Number(section.departmentId) === Number(departmentId) && Number(section.semesterId) === Number(semesterId))
    .flatMap((section) => {
      const rows = rowsBySection.get(section.id);
      if (!rows) return [];
      const lockReason = resetBlockReason(rows.map((row) => row.status));
      const classCount = new Set(rows.map((row) => row.courseId || row.subjectId || row.courseCode)).size;
      return [{
        sectionId: section.id, sectionName: section.name, yearLevel: section.yearLevel,
        requiredSubjects: classCount, plottedSubjects: classCount,
        scheduleIds: rows.map((row) => Number(row.id)).filter((id) => Number.isFinite(id) && id > 0),
        isReady: lockReason === null,
        blockedReason: lockReason ?? "",
      }];
    })
    .sort((a, b) => a.yearLevel - b.yearLevel || a.sectionName.localeCompare(b.sectionName));
}
