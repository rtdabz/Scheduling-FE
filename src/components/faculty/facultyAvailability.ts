export interface AvailabilityWindow {
  id?: number;
  day_index: number;
  day_label?: string | null;
  start_time: string;
  end_time: string;
}

export interface AvailabilityResponse {
  faculty_id: number;
  employment_type: 'full-time' | 'part-time';
  opening_time: string;
  closing_time: string;
  availability_revision?: string;
  max_windows?: number;
  /** "standard" applies the employment type's default hours. */
  availability_mode?: 'standard' | 'custom';
  /** Added windows extend the default hours. */
  availabilities: AvailabilityWindow[];
  /** The employment type's standard week, clipped to operating hours. */
  standard_availabilities?: AvailabilityWindow[];
  existing_conflicts?: {
    schedule_id: number;
    course_code: string | null;
    section_name: string | null;
    day: string;
    start_time: string;
    end_time: string;
  }[];
}
