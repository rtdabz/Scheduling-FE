import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import type { CalendarSchedule, GanttDay } from '../vpaa/calendar/ganttLayout';
import { clearDataCache } from '../../lib/dataCache';
import { publishSavedInstructorAvailability } from '../../lib/instructorAvailabilitySync';
import { publishLiveTopics } from '../../lib/liveUpdates';
import { resetTimeGrid } from '../../lib/timeGrid';
import InstructorAssignment from './InstructorAssignment';
import CrossDepartmentAssignments from './CrossDepartmentAssignments';
import { useWorkflowGuide } from '../../hooks/useWorkflowGuide';
import type { ApiScheduleRecord } from './SchedulerPanel/types';
import type FacultyModal from './SchedulerPanel/Modals/FacultyModal';

const { get, patch, post, autoAssign, confirm } = vi.hoisted(() => ({
  get: vi.fn(), patch: vi.fn(), post: vi.fn(), autoAssign: vi.fn(), confirm: vi.fn(),
}));
vi.mock('../../lib/api', () => ({ default: { get, patch, post } }));
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, confirm }) }));
vi.mock('../../hooks/useWorkflowGuide', () => ({ useWorkflowGuide: vi.fn() }));
vi.mock('../../hooks/useLiveRefresh', () => ({ useLiveRevision: () => 0 }));
vi.mock('../../lib/liveUpdates', () => ({ publishLiveTopics: vi.fn() }));
vi.mock('./SchedulerPanel/Modals/AutoAssignModal', () => ({ default: (props: unknown) => { autoAssign(props); return null; } }));
vi.mock('../vpaa/calendar/MasterGantt', () => ({ default: ({ days, onSelect }: {
  days: GanttDay[]; onSelect: (schedule: CalendarSchedule) => void;
}) => <>{days.flatMap((day) => day.rows.flatMap((row) => row.blocks.map(({ schedule }) => (
  <button key={schedule.id} onClick={() => onSelect(schedule)}>Class {schedule.id}</button>
))))}</> }));
vi.mock('./SchedulerPanel/Modals/FacultyModal', () => ({ default: ({
  facultyAssignmentPopup, handlePopupFacultyChange, handleAssignFaculty, popupConflictWarning,
}: ComponentProps<typeof FacultyModal>) => facultyAssignmentPopup ? (
  <form role="dialog" onSubmit={handleAssignFaculty}>
    Instructor editor
    <button type="button" onClick={() => handlePopupFacultyChange('10')}>Select sample instructor</button>
    <button type="submit">Save instructor selection</button>
    {popupConflictWarning && <p>{popupConflictWarning}</p>}
  </form>
) : null }));

const departments = [
  { id: 6, department_code: 'CIT', department_name: 'Information Technology' },
  { id: 7, department_code: 'CLIS', department_name: 'Library and Information Science' },
  { id: 8, department_code: 'CHM', department_name: 'Hospitality Management' },
];
const courseDefaults = {
  id: 1, course_code: 'IT 101', course_name: 'Information Technology', subject_code: 'IT 101',
  subject_name: 'Information Technology', course_category: 'minor', subject_category: 'minor',
  department_id: 7, teaching_department_id: 6 as number | null, program_id: null as number | null,
  teaching_program_id: null as number | null, units: 3,
};
const course = (id: number, overrides: Partial<typeof courseDefaults> = {}) => ({ ...courseDefaults, id, ...overrides });
const scheduleDefaults = {
  id: 1, semester_id: 1, department_id: 7, course_id: 1, section_id: 31, faculty_id: 10 as number | null,
  program_id: null as number | null,
  mode: undefined as ApiScheduleRecord['mode'],
  faculty_assignment_done: false, status: 'approved', day: 'Monday', start_time: '08:00:00', end_time: '09:30:00',
  instructor_assignment_visible: true,
  instructor_assignment_incoming: undefined as boolean | undefined,
  instructor_assignment_returnable: false,
  split_group_id: null as string | null,
  section: { section_name: 'BLIS 1A' } as { section_name: string; program_id?: number | null },
  room: { room_code: 'LIB-101' } as { room_code: string } | null,
  faculty: { first_name: 'IT', last_name: 'Instructor' } as { first_name: string; last_name: string } | null,
};
const schedule = (id: number, overrides: Partial<typeof scheduleDefaults> = {}) => ({ ...scheduleDefaults, id, ...overrides });
const faculty = {
  id: 10, first_name: 'IT', last_name: 'Instructor', department_id: 6, status: 'active',
  program_id: null as number | null,
  standard_availabilities: undefined as { day_index: number; start_time: string; end_time: string }[] | undefined,
  availabilities: undefined as { day_index: number; start_time: string; end_time: string }[] | undefined,
};
let payload: {
  active_semester: { id: number; semester: string; academic_year: string; is_active: boolean };
  current_department_id: number; departments: typeof departments;
  subjects: ReturnType<typeof course>[]; schedules: ReturnType<typeof schedule>[]; faculties: typeof faculty[];
  faculty_bookings?: ApiScheduleRecord[];
  time_grid?: { opening_time: string; closing_time: string; slot_minutes: number };
};
beforeEach(() => {
  clearDataCache(); localStorage.clear(); sessionStorage.clear(); vi.clearAllMocks();
  localStorage.setItem('user', JSON.stringify({ role: 'secretary', department_id: 6 }));
  localStorage.setItem('instructor-assignment:view', 'list');
  window.history.replaceState(null, '', '/');
  payload = {
    active_semester: { id: 1, semester: '1st', academic_year: '2026-2027', is_active: true },
    current_department_id: 6, departments, subjects: [course(1)], schedules: [schedule(1)], faculties: [faculty],
  };
  get.mockImplementation((url: string) => Promise.resolve({ data: url === '/instructor-assignments' ? payload : [] }));
  patch.mockImplementation((url: string, body: { faculty_id: number | null }) => Promise.resolve(url.startsWith('/schedules/batch-') ? { data: {} } : {
    data: { schedule: { ...payload.schedules[0], faculty_id: body.faculty_id, faculty: body.faculty_id ? faculty : null } },
  }));
});
afterEach(() => {
  cleanup();
  resetTimeGrid();
});

it('shows a load error with retry before confirming an empty Cross-Department queue', async () => {
  get.mockRejectedValueOnce({ response: { status: 422, data: { message: 'Your account must belong to a department.' } } });
  render(<CrossDepartmentAssignments />);

  const alert = await screen.findByRole('alert');
  expect(within(alert).getByText('Your account must belong to a department.')).toBeTruthy();
  expect(screen.queryByText('No approved classes yet.')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Offering departments' })).toBeNull();

  payload.schedules = [];
  fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('No approved classes yet.')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

const openDepartment = async (code = 'CLIS') => {
  fireEvent.click(await screen.findByRole('button', { name: `View ${code} timetable` }));
};
const expandSection = (name = 'BLIS 1A') => {
  // Sections are always open; just confirm the section rendered.
  expect(screen.getByRole('region', { name: `Section ${name}` })).toBeTruthy();
};

it.each([true, false])('retries an over-limit assignment only after explicit confirmation (%s)', async (proceed) => {
  payload.schedules = [schedule(1, { faculty_id: null, faculty: null })];
  const message = 'IT Instructor would carry 32 of 30 units.';
  patch.mockRejectedValueOnce({ response: { status: 422, data: {
    message,
    pro_bono_confirmation_required: { token: 'signed-projection' },
  } } });
  confirm.mockResolvedValueOnce(proceed);

  render(<InstructorAssignment />);
  await openDepartment();
  fireEvent.click(screen.getByRole('button', { name: 'Grid' }));
  fireEvent.click(screen.getByRole('button', { name: 'Class 1' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: 'Select sample instructor' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Save instructor selection' }));

  await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
    message, confirmLabel: 'Proceed', cancelLabel: 'Cancel',
  })));
  if (proceed) {
    await waitFor(() => expect(patch).toHaveBeenNthCalledWith(2, '/instructor-assignments/1', {
      faculty_id: 10, expected_active_semester_id: 1, pro_bono_confirmation: 'signed-projection',
    }));
  } else {
    expect(patch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog')).toBeTruthy();
  }
});

it('clears only server availability refusals covered by the refreshed windows', async () => {
  payload.schedules = [
    schedule(1, { faculty_id: null, faculty: null }),
    schedule(2, { faculty_id: null, faculty: null, day: 'Tuesday' }),
  ];
  patch.mockRejectedValueOnce({ isAxiosError: true, response: { status: 422, data: { violations: [
    { rule: 'part_time_faculty_availability', schedule_id: 1, message: 'Monday needs an added window.' },
    { rule: 'part_time_faculty_availability', schedule_id: 2, message: 'Tuesday needs an added window.' },
  ] } } });
  const { rerender } = render(<InstructorAssignment />);
  await openDepartment();
  fireEvent.click(screen.getByRole('button', { name: 'Grid' }));
  fireEvent.click(screen.getByRole('button', { name: 'Class 1' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: 'Select sample instructor' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Save instructor selection' }));
  await dialog.findByText('Monday needs an added window. Tuesday needs an added window.');

  const monday = { day_index: 0, start_time: '08:00:00', end_time: '10:00:00' };
  act(() => publishSavedInstructorAvailability({ faculty_id: 10, standard_availabilities: [], availabilities: [monday] }));
  expect(dialog.getByText('Tuesday needs an added window.')).toBeTruthy();
  expect(dialog.queryByText(/Monday needs an added window/)).toBeNull();

  payload = { ...payload, faculties: [{ ...faculty, standard_availabilities: [], availabilities: [monday] }] };
  rerender(<InstructorAssignment refreshToken={1} />);
  await dialog.findByText('Tuesday needs an added window.');
  expect(dialog.queryByText(/Monday needs an added window/)).toBeNull();

  payload = { ...payload, faculties: [{ ...faculty, standard_availabilities: [], availabilities: [monday, { ...monday, day_index: 1 }] }] };
  rerender(<InstructorAssignment refreshToken={2} />);
  await waitFor(() => expect(dialog.queryByText(/needs an added window/)).toBeNull());
  expect(screen.getByRole('dialog')).toBeTruthy();
});

describe('assignment help context', () => {
  const steps = () => {
    const guide = vi.mocked(useWorkflowGuide).mock.calls.at(-1)![0];
    return typeof guide.steps === 'function' ? guide.steps() : guide.steps;
  };

  it('starts inside a deep-linked department and preserves the saved Grid view', async () => {
    localStorage.setItem('instructor-assignment:view', 'grid');
    window.history.replaceState(null, '', '/secretary/instructor-assignment?department=7');
    expect(window.location.search).toBe('?department=7');
    render(<InstructorAssignment />);
    await screen.findByRole('button', { name: 'Back to departments' }, { timeout: 5000 });
    const guideSteps = steps();
    expect(guideSteps.some((step) => step.element === '#instructor-assignment-overview')).toBe(false);
    expect(guideSteps.some((step) => step.element === '#instructor-assignment-timetable')).toBe(true);
    guideSteps.forEach((step) => expect(document.querySelector(step.element)).toBeTruthy());
    expect(localStorage.getItem('instructor-assignment:view')).toBe('grid');
    expect(patch).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('keeps immediate-save instructor choices review-only in List view', async () => {
    payload.schedules[0].status = 'approved';
    render(<InstructorAssignment />);
    await openDepartment();
    const guideSteps = steps();
    expect(guideSteps.find((step) => step.element === '#instructor-assignment-worklist')?.action).toBeUndefined();
    expect(guideSteps.every((step) => step.action !== 'select' && step.action !== 'submit')).toBe(true);
    expect(patch).not.toHaveBeenCalled();
  });

  it('uses the same contextual workspace help for delegated assignments', async () => {
    render(<CrossDepartmentAssignments />);
    await openDepartment();
    const guide = vi.mocked(useWorkflowGuide).mock.calls.at(-1)![0];
    expect(guide.id).toBe('cross-department-assignment');
    steps().forEach((step) => expect(document.querySelector(step.element)).toBeTruthy());
    expect(patch).not.toHaveBeenCalled();
  });
});

describe('cross-department assignment visibility', () => {
  it.each([true, false])('shows only Sociology courses in BSCD sections with explicit delegation %s', async (explicit) => {
    localStorage.setItem('user', JSON.stringify({ role: 'program_head', department_id: 6, program_id: 8 }));
    payload.faculties = [{ ...faculty, program_id: 8 }];
    payload.subjects = [
      course(1, { course_code: 'SCC 1', department_id: 6, program_id: 8, course_category: 'major',
        teaching_department_id: explicit ? 6 : null, teaching_program_id: explicit ? 8 : null }),
      course(2, { course_code: 'CD 1', department_id: 6, program_id: 9, course_category: 'major', teaching_program_id: 9 }),
    ];
    payload.schedules = [
      schedule(1, { department_id: 6, program_id: 8, section: { section_name: 'BAS 1A', program_id: 8 } }),
      // The current section identity takes precedence over stale schedule ownership.
      schedule(2, { department_id: 6, program_id: 8, section_id: 32, section: { section_name: 'BSCD 1A', program_id: 9 } }),
      schedule(3, { department_id: 6, program_id: 9, section_id: 32, day: 'Wednesday', section: { section_name: 'BSCD 1A', program_id: 9 } }),
      schedule(4, { department_id: 6, program_id: 9, course_id: 2, section_id: 32,
        instructor_assignment_visible: false, section: { section_name: 'BSCD 1A', program_id: 9 } }),
    ];
    render(<CrossDepartmentAssignments />);
    await openDepartment('CIT');
    expect(screen.getByRole('region', { name: 'Section BSCD 1A' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Section BAS 1A' })).toBeNull();
    expect(screen.getAllByText('SCC 1')).toHaveLength(1);
    expect(screen.queryByText('CD 1')).toBeNull();
    expect(screen.getByText('1 of 1 classes assigned')).toBeTruthy();
    expect(autoAssign.mock.calls.at(-1)?.[0].schedules.map((row: { id: string }) => row.id)).toEqual(['2', '3']);
    const assign = screen.getByRole<HTMLButtonElement>('button', { name: 'Assign' });
    expect(assign.disabled).toBe(false);
    fireEvent.click(assign);
    expect(autoAssign.mock.calls.at(-1)?.[0].isOpen).toBe(true);
    expect(get.mock.calls.some(([path]) => path === '/initial-data')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Grid' }));
    expect(screen.getByRole('button', { name: 'Class 2' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Class 1' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Class 4' })).toBeNull();
  });

  it('returns only the explicitly delegated class while keeping the implicit class available for staffing', async () => {
    localStorage.setItem('user', JSON.stringify({ role: 'program_head', department_id: 6, program_id: 8 }));
    payload.subjects = [
      course(1, { course_code: 'EXPLICIT 1', department_id: 6, program_id: 9, teaching_department_id: 6, teaching_program_id: 8 }),
      course(2, { course_code: 'IMPLICIT 2', department_id: 6, program_id: 8, course_category: 'major', teaching_department_id: null }),
    ];
    const unstaffed = { department_id: 6, program_id: 9, faculty_id: null, faculty: null, section: { section_name: 'BSCD 1A', program_id: 9 } };
    payload.schedules = [
      schedule(1, { ...unstaffed, instructor_assignment_returnable: true }),
      schedule(2, { ...unstaffed, instructor_assignment_returnable: true, day: 'Wednesday' }),
      schedule(3, { ...unstaffed, course_id: 2 }),
    ];
    post.mockResolvedValue({ data: { schedules: [], sections_returned: 1, message: 'One section returned.' } });

    render(<InstructorAssignment />);
    await openDepartment('CIT');
    expect(screen.getByText('IMPLICIT 2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Return Unassigned (1)' }));
    expect(screen.getByText(/Return 1 section to the offering timetable: EXPLICIT 1/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Return Sections' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/instructor-assignments/return-sections', {
      schedule_ids: [1], expected_active_semester_id: 1,
    }));
  });

  it('excludes denied receiving-program rows from departments, counts and deep links', async () => {
    payload.schedules[0].instructor_assignment_visible = false;
    window.history.replaceState(null, '', '/secretary/cross-department-assignments?department=7');
    const workspace = vi.fn();
    render(<InstructorAssignment onWorkspaceStateChange={workspace} />);
    await screen.findByText('No approved classes yet.');
    expect(screen.queryByRole('button', { name: 'View CLIS timetable' })).toBeNull();
    expect(screen.queryByText('IT 101')).toBeNull();
    expect(workspace.mock.calls.at(-1)?.[0].scheduleIds).toEqual([]);
  });

  it('uses the same server classification as the pending badge for local and incoming classes', async () => {
    payload.subjects = [course(1), course(2, { course_code: 'LOCAL 2' })];
    payload.schedules = [
      schedule(1, { instructor_assignment_incoming: true, faculty_id: null, faculty: null }),
      schedule(2, { instructor_assignment_incoming: false, faculty_id: null, faculty: null, course_id: 2 }),
    ];
    render(<InstructorAssignment />);
    await openDepartment();
    expect(screen.getByText('IT 101')).toBeTruthy();
    expect(screen.queryByText('LOCAL 2')).toBeNull();
  });

  it('excludes another receiving program even when the offering department differs', async () => {
    localStorage.setItem('user', JSON.stringify({ role: 'program_head', department_id: 6, program_id: 12 }));
    payload.subjects[0].teaching_program_id = 11;
    render(<InstructorAssignment />);
    await screen.findByText('No approved classes yet.');
    expect(screen.queryByRole('button', { name: 'View CLIS timetable' })).toBeNull();
  });

  it.each(['draft', 'submitted', 'revision', 'approved_by_dean', 'conditionally_approved'])('keeps %s classes out of view even with a retained instructor', async (status) => {
    payload.schedules = [
      schedule(1, { status }), schedule(2, { status, day: 'Tuesday' }),
      schedule(3, { status, faculty_id: null, faculty: null, section_id: 32, section: { section_name: 'BLIS 1B' } }),
    ];
    render(<InstructorAssignment />);
    await screen.findByText('No approved classes yet.');
    expect(screen.queryByRole('button', { name: 'View CLIS timetable' })).toBeNull();
    expect(screen.queryByText(/incoming/i)).toBeNull();
    expect(patch).not.toHaveBeenCalled(); expect(post).not.toHaveBeenCalled();
  });

  it('shows finalized classes read-only without duplicate courses or other teaching departments', async () => {
    payload.subjects.push(course(2, { course_code: 'HIDDEN', teaching_department_id: 8 }));
    payload.schedules = [
      schedule(1, { status: 'finalized' }), schedule(2, { status: 'finalized', day: 'Tuesday' }),
      schedule(3, { status: 'submitted', faculty_id: null, faculty: null, section_id: 32, section: { section_name: 'BLIS 1B' } }),
      schedule(4, { status: 'approved', course_id: 2 }),
    ];
    const workspace = vi.fn();
    render(<InstructorAssignment onWorkspaceStateChange={workspace} />);
    await openDepartment(); expandSection();
    expect(screen.getAllByText('IT 101')).toHaveLength(1);
    expect(screen.getByText('IT Instructor')).toBeTruthy();
    expect(screen.queryByText('HIDDEN')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Section BLIS 1B' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Instructor for IT 101 BLIS 1A' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Clear All Instructors' }) as HTMLButtonElement).disabled).toBe(true);
    expect(workspace.mock.calls.at(-1)?.[0].scheduleIds).toEqual([1, 2]);
    fireEvent.click(screen.getByRole('button', { name: 'Grid' }));
    fireEvent.click(screen.getByRole('button', { name: 'Class 1' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(patch).not.toHaveBeenCalled(); expect(post).not.toHaveBeenCalled();
  });

  it('lists only VPAA-approved classes in both List and Grid and counts classes, not meeting blocks', async () => {
    payload.schedules = [
      schedule(1, { status: 'submitted' }),
      schedule(2, { status: 'approved', section_id: 32, section: { section_name: 'BLIS 1B' } }),
      schedule(5, { status: 'approved', section_id: 32, section: { section_name: 'BLIS 1B' }, day: 'Wednesday' }),
      schedule(3, { status: 'approved_by_dean', section_id: 33, section: { section_name: 'BLIS 1C' } }),
    ];
    render(<InstructorAssignment />);
    expect(await screen.findByText('1 of 1 classes staffed')).toBeTruthy();
    await openDepartment();
    expect(screen.queryByRole('region', { name: 'Section BLIS 1A' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Section BLIS 1C' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Section BLIS 1B' })).toBeTruthy();
    expect(screen.getByText('1 of 1 classes assigned')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Grid' }));
    expect(screen.getByRole('button', { name: 'Class 2' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Class 1' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Class 3' })).toBeNull();
  });

  it('keeps approved assignments in other departments editable', async () => {
    payload.schedules = [schedule(1, { status: 'approved' }), schedule(2, {
      status: 'approved', department_id: 8, section_id: 41, section: { section_name: 'BSHM 1A' },
    })];
    render(<InstructorAssignment />);
    await openDepartment('CHM'); expandSection('BSHM 1A');
    expect(screen.getByRole('combobox', { name: 'Instructor for IT 101 BSHM 1A' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Grid' }));
    fireEvent.click(screen.getByRole('button', { name: 'Class 2' }));
    expect(screen.getByRole('dialog').textContent).toContain('Instructor editor');
  });

  it('includes sibling program delegation once and protects hidden local assignments when clearing a section', async () => {
    payload.subjects = [
      course(1, { department_id: 6, program_id: 12, teaching_program_id: 11 }),
      course(2, { department_id: 6, teaching_department_id: 6, program_id: 12, course_code: 'LOCAL' }),
    ];
    payload.schedules = [
      schedule(1, { department_id: 6, status: 'approved' }),
      schedule(2, { department_id: 6, status: 'approved', day: 'Tuesday' }),
      schedule(3, { department_id: 6, course_id: 2, status: 'approved' }),
    ];
    const workspace = vi.fn();
    render(<InstructorAssignment onWorkspaceStateChange={workspace} />);
    await openDepartment('CIT'); expandSection();
    expect(screen.getAllByText('IT 101')).toHaveLength(1);
    expect(screen.queryByText('LOCAL')).toBeNull();
    expect(workspace.mock.calls.at(-1)?.[0].scheduleIds).toEqual([1, 2]);
    const clear = screen.getByRole('button', { name: 'Clear All Instructors' }) as HTMLButtonElement;
    expect(clear.disabled).toBe(true); fireEvent.click(clear);
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove instructor from IT 101 BLIS 1A' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/instructor-assignments/1', { faculty_id: null, expected_active_semester_id: 1 }));
  });

  it('refreshes assignments after the server detects a semester change', async () => {
    patch.mockRejectedValueOnce({ response: { status: 409, data: { message: 'The active semester changed.' } } });
    render(<InstructorAssignment />);
    await openDepartment();
    const remove = screen.getByRole('button', { name: 'Remove instructor from IT 101 BLIS 1A' });
    fireEvent.click(remove);
    await waitFor(() => expect(publishLiveTopics).toHaveBeenCalledWith(['assignments']));
    expect(screen.getByRole('button', { name: 'Remove instructor from IT 101 BLIS 1A' })).toBeTruthy();
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it('does not offer another sibling teaching program to a program head', async () => {
    localStorage.setItem('user', JSON.stringify({ role: 'program_head', department_id: 6, program_id: 12 }));
    payload.subjects = [course(1, { department_id: 6, program_id: 12, teaching_program_id: 11 })];
    payload.schedules = [schedule(1, { department_id: 6, status: 'approved' })];
    render(<InstructorAssignment />);
    await screen.findByText('No approved classes yet.');
    expect(screen.queryByRole('button', { name: 'View CIT timetable' })).toBeNull();
  });
});

describe('Cross-Department bulk actions', () => {
  it('labels roomless online meetings as Online when assigning instructors', async () => {
    payload.schedules = [
      schedule(1, { mode: 'on-site' }),
      schedule(2, { mode: 'online', room: null, day: 'Wednesday' }),
      schedule(3, { mode: 'on-site', room: null, section_id: 32, section: { section_name: 'BLIS 1B' } }),
    ];
    render(<CrossDepartmentAssignments />);
    await openDepartment();
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }));

    expect(autoAssign.mock.calls.at(-1)?.[0]).toMatchObject({
      isOpen: true,
      schedules: [
        { id: '1', roomName: 'LIB-101' },
        { id: '2', roomName: 'Online' },
        { id: '3', roomName: 'Room not set' },
      ],
    });
    expect(within(screen.getByRole('region', { name: 'Section BLIS 1A' })).getByText('LIB-101, Online')).toBeTruthy();
  });

  it('checks the instructor’s bookings outside the incoming timetable', async () => {
    payload.time_grid = { opening_time: '06:00', closing_time: '21:00', slot_minutes: 30 };
    payload.schedules = [schedule(1, { faculty_id: null, faculty: null, start_time: '06:00:00', end_time: '07:00:00' })];
    payload.faculty_bookings = [{
      id: 10, semester_id: 1, department_id: 6, course_id: 2, section_id: 40, room_id: null,
      faculty_id: 10, day: 'Monday', start_time: '06:30:00', end_time: '07:00:00', status: 'draft',
      course: { course_code: 'LOCAL 1' }, section: { section_name: 'BSIT 1A' },
    }];
    render(<CrossDepartmentAssignments />);
    await openDepartment();
    const conflict = autoAssign.mock.calls.at(-1)?.[0].checkFacultyConflict('10', '1');
    expect(conflict).toContain('LOCAL 1');
    expect(conflict).toMatch(/6:30\s*AM/i);
  });

  it('rejects rows the assignment workspace excludes', async () => {
    payload.schedules[0].instructor_assignment_visible = false;
    payload.schedules.push(schedule(2, { faculty_id: null, faculty: null }));
    render(<CrossDepartmentAssignments />);
    await openDepartment();
    expect(autoAssign.mock.calls.at(-1)?.[0].schedules.map((row: { id: string }) => row.id)).toEqual(['2']);
    expect((screen.getByRole('button', { name: 'Done Assigning' }) as HTMLButtonElement).disabled).toBe(true);
    const modal = autoAssign.mock.calls.at(-1)?.[0];
    await act(async () => {
      expect(await modal.onAssign([{ scheduleIds: ['1'], facultyId: '10' }])).toBe(false);
      expect(await modal.onRemoveAssignment(['1'])).toBe(false);
    });
    expect(patch).not.toHaveBeenCalled();
  });

  it('offers no bulk actions while the source timetable awaits VPAA approval', async () => {
    payload.schedules[0].status = 'submitted';
    render(<CrossDepartmentAssignments />);
    await screen.findByText('No approved classes yet.');
    expect(screen.queryByRole('button', { name: 'Done Assigning' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Assign' })).toBeNull();
    expect(patch).not.toHaveBeenCalled();
  });

  it('offers only approved rows from a mixed timetable and rejects retained row mutations', async () => {
    payload.schedules[0].status = 'submitted';
    payload.schedules.push(schedule(2, { status: 'approved', section_id: 32, section: { section_name: 'BLIS 1B' } }));
    render(<CrossDepartmentAssignments />);
    await openDepartment();
    expect((screen.getByRole('button', { name: 'Assign' }) as HTMLButtonElement).disabled).toBe(false);
    const modal = autoAssign.mock.calls.at(-1)?.[0];
    expect(modal.schedules.map((row: { id: string }) => row.id)).toEqual(['2']);
    // The list is auto-saved per offering department, apart from Schedule Management's list.
    expect(modal.draftScope).toEqual({ semesterId: 1, departmentId: 6, context: 'cross_department:7' });
    await act(async () => {
      expect(await modal.onAssign([{ scheduleIds: ['1'], facultyId: '10' }])).toBe(false);
      expect(await modal.onRemoveAssignment(['1'])).toBe(false);
      await modal.onAssign([{ scheduleIds: ['2'], facultyId: '10' }]);
    });
    expect(patch).toHaveBeenCalledExactlyOnceWith('/schedules/batch-faculty', {
      assignments: [{ schedule_ids: [2], faculty_id: 10 }], expected_active_semester_id: 1,
    });
  });

  it('preserves Done Assigning for a fully approved assigned timetable', async () => {
    payload.schedules[0].status = 'approved';
    render(<CrossDepartmentAssignments />);
    await openDepartment();
    fireEvent.click(screen.getByRole('button', { name: 'Done Assigning' }));
    await waitFor(() => expect(patch).toHaveBeenCalledExactlyOnceWith('/schedules/batch-faculty-done', {
      done: true, ids: [1], expected_active_semester_id: 1,
    }));
  });

  it.each([false, true])('excludes finalized classes from completion updates when the editable class is done: %s', async (done) => {
    payload.schedules = [
      schedule(1, { status: 'finalized', faculty_assignment_done: true }),
      schedule(2, { section_id: 32, section: { section_name: 'BLIS 1B' }, faculty_assignment_done: done }),
      schedule(3, { day: 'Wednesday' }),
    ];
    render(<CrossDepartmentAssignments />);
    await openDepartment();
    expect(screen.getByRole('region', { name: 'Section BLIS 1A' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: done ? 'Reassignment' : 'Done Assigning' }));
    await waitFor(() => expect(patch).toHaveBeenCalledExactlyOnceWith('/schedules/batch-faculty-done', {
      done: !done, ids: [2], expected_active_semester_id: 1,
    }));
  });

  it('uses the refreshed staffing state when an instructor is archived after completion', async () => {
    patch.mockImplementationOnce(async () => {
      payload.schedules = [schedule(1, { faculty_id: null, faculty: null, faculty_assignment_done: false })];
      return { data: { schedules: payload.schedules } };
    });
    render(<CrossDepartmentAssignments />);
    await openDepartment();
    fireEvent.click(screen.getByRole('button', { name: 'Done Assigning' }));

    await screen.findByText('0 of 1 classes assigned');
    await waitFor(() => expect((screen.getByRole('button', { name: 'Done Assigning' }) as HTMLButtonElement).disabled).toBe(true));
    expect((screen.getByRole('button', { name: 'Assign' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole('combobox', { name: 'Instructor for IT 101 BLIS 1A' })).toBeTruthy();
  });
});
