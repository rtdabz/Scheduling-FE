import type { AvailabilityResponse } from '../components/faculty/facultyAvailability';
import type { Faculty } from '../pages/ClassSchedules/SchedulerPanel/types';
import { getCachedData, patchCachedData } from './dataCache';
import { publishLiveTopics } from './liveUpdates';
import { getStoredUser, type StoredUser } from './storedUser';

type SavedAvailability = Pick<AvailabilityResponse,
  'faculty_id' | 'availabilities' | 'standard_availabilities' | 'availability_mode'>;

const SAVED_AVAILABILITY_EVENT = 'wicars:instructor-availability-saved';

export const schedulerCacheKeyFor = (user: StoredUser | null): string =>
  `scheduler:v22:${user?.role ?? 'user'}:${user?.id ?? user?.department_id ?? 'current'}:${user?.program_id ?? 'all'}`;

export const instructorAssignmentsCacheKeyFor = (user: StoredUser | null): string =>
  `page:instructor-assignments:v10:${user?.role ?? 'user'}:${user?.department_id ?? 'all'}:${user?.program_id ?? 'all'}`;

const updateExistingFaculty = <T extends { id: number | string }>(faculties: T[], facultyId: number, update: (faculty: T) => T): T[] => {
  const index = faculties.findIndex(faculty => String(faculty.id) === String(facultyId));
  if (index === -1) return faculties;
  const updated = faculties.slice();
  updated[index] = update(faculties[index]);
  return updated;
};

export const applySavedSchedulerAvailability = (faculties: Faculty[], saved: SavedAvailability): Faculty[] =>
  updateExistingFaculty(faculties, saved.faculty_id, faculty => ({
    ...faculty,
    availabilities: saved.availabilities.map((window, index) => ({ ...window, id: window.id ?? index, faculty_id: saved.faculty_id })),
    availabilityMode: saved.availability_mode ?? (saved.availabilities.length > 0 ? 'custom' : 'standard'),
    ...(saved.standard_availabilities && { standardAvailabilities: saved.standard_availabilities }),
  }));

type ApiAvailability = Pick<SavedAvailability, 'availabilities' | 'standard_availabilities'>;
type ApiFacultyAvailability = { id: number } & Partial<ApiAvailability>;

export const applySavedAssignmentAvailability = <T extends ApiFacultyAvailability>(faculties: T[], saved: SavedAvailability): T[] =>
  updateExistingFaculty(faculties, saved.faculty_id, faculty => ({
    ...faculty,
    availabilities: saved.availabilities,
    ...(saved.standard_availabilities && { standard_availabilities: saved.standard_availabilities }),
  }));

export const observeSavedInstructorAvailability = (callback: (saved: SavedAvailability) => void): (() => void) => {
  const handle = (event: Event) => callback((event as CustomEvent<SavedAvailability>).detail);
  window.addEventListener(SAVED_AVAILABILITY_EVENT, handle);
  return () => window.removeEventListener(SAVED_AVAILABILITY_EVENT, handle);
};

export const publishSavedInstructorAvailability = (saved: SavedAvailability): void => {
  // Keep background revalidation, and replace only the saved windows in any warm workspaces.
  publishLiveTopics(['faculty']);
  const user = getStoredUser();
  if (!user) return;

  const schedulerKey = schedulerCacheKeyFor(user);
  const scheduler = getCachedData<{ faculties: Faculty[] }>(schedulerKey);
  if (Array.isArray(scheduler?.faculties)) {
    const faculties = applySavedSchedulerAvailability(scheduler.faculties, saved);
    if (faculties !== scheduler.faculties) patchCachedData(schedulerKey, { faculties });
  }

  const assignmentsKey = instructorAssignmentsCacheKeyFor(user);
  const assignments = getCachedData<{ faculties: ApiFacultyAvailability[] }>(assignmentsKey);
  if (Array.isArray(assignments?.faculties)) {
    const faculties = applySavedAssignmentAvailability(assignments.faculties, saved);
    if (faculties !== assignments.faculties) patchCachedData(assignmentsKey, { faculties });
  }

  window.dispatchEvent(new CustomEvent<SavedAvailability>(SAVED_AVAILABILITY_EVENT, { detail: saved }));
};
