import { FULL_DAY_NAMES } from "../../../../lib/timeGrid";

export const orderDays = (days: readonly string[]): string[] =>
  FULL_DAY_NAMES.filter((day) => days.includes(day));

export type DeliveryModeOption = "on-site" | "online" | "field";

export type GenerationScope = {
  token: string;
  sections_evaluated: number;
  sections_with_existing_courses: number;
  sections_eligible: number;
  courses_excluded: number;
  courses_remaining: number;
  sections: {
    section_id: number;
    section_name: string;
    curriculum_id: number | null;
    existing_course_ids: number[];
    eligible_course_ids: number[];
    locked_course_ids: number[];
  }[];
};
