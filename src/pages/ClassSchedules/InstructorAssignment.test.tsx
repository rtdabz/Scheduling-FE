import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarSchedule, GanttDay } from '../vpaa/calendar/ganttLayout';
import { clearDataCache } from '../../lib/dataCache';
import { publishLiveTopics } from '../../lib/liveUpdates';
import InstructorAssignment from './InstructorAssignment';
import CrossDepartmentAssignments from './CrossDepartmentAssignments';
import { useWorkflowGuide } from '../../hooks/useWorkflowGuide';
import type { ScheduleItem } from './SchedulerPanel/types';

const { get, patch, post, useScheduler, autoAssign } = vi.hoisted(() => ({
  get: vi.fn(), patch: vi.fn(), post: vi.fn(), useScheduler: vi.fn(), autoAssign: vi.fn(),
}));
vi.mock('../../lib/api', () => ({ default: { get, patch, post } }));
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../hooks/useWorkflowGuide', () => ({ useWorkflowGuide: vi.fn() }));
vi.mock('../../hooks/useLiveRefresh', () => ({ useLiveRevision: () => 0 }));
vi.mock('../../lib/liveUpdates', () => ({ publishLiveTopics: vi.fn() }));
vi.mock('./SchedulerPanel/hooks/useScheduler', () => ({ useScheduler }));
vi.mock('./SchedulerPanel/Modals/AutoAssignModal', () => ({ default: (props: unknown) => { autoAssign(props); return null; } }));
vi.mock('../vpaa/calendar/MasterGantt', () => ({ default: ({ days, onSelect }: {
  days: GanttDay[]; onSelect: (schedule: CalendarSchedule) => void;
}) => <>{days.flatMap((day) => day.rows.flatMap((row) => row.blocks.map(({ schedule }) => (
  <button key={schedule.id} onClick={() => onSelect(schedule)}>Class {schedule.id}</button>
))))}</> }));
vi.mock('./SchedulerPanel/Modals/FacultyModal', () => ({ default: ({ facultyAssignmentPopup }: {
  facultyAssignmentPopup: unknown;
}) => facultyAssignmentPopup ? <div role="dialog">Instructor editor</div> : null }));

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
  faculty_assignment_done: false, status: 'approved', day: 'Monday', start_time: '08:00:00', end_time: '09:30:00',
  instructor_assignment_visible: true,
  instructor_assignment_incoming: undefined as boolean | undefined,
  instructor_assignment_returnable: false,
  split_group_id: null as string | null,
  section: { section_name: 'BLIS 1A' } as { section_name: string; program_id?: number | null }, room: { room_code: 'LIB-101' },
  faculty: { first_name: 'IT', last_name: 'Instructor' } as { first_name: string; last_name: string } | null,
};
const schedule = (id: number, overrides: Partial<typeof scheduleDefaults> = {}) => ({ ...scheduleDefaults, id, ...overrides });
const faculty = { id: 10, first_name: 'IT', last_name: 'Instructor', department_id: 6, status: 'active' };
let payload: {
  active_semester: { id: number; semester: string; academic_year: string; is_active: boolean };
  current_department_id: number; departments: typeof departments;
  subjects: ReturnType<typeof course>[]; schedules: ReturnType<typeof schedule>[]; faculties: typeof faculty[];
};
const scheduler = {
  schedules: [] as Array<Pick<ScheduleItem, 'id' | 'departmentId' | 'programId' | 'courseId' | 'sectionId' | 'semesterId' | 'splitGroupId' | 'facultyAssignmentDone' | 'instructorAssignmentVisible'> & { status: string }>,
  subjects: [] as Array<{ id: string; category: string; departmentId: number; teachingDepartmentId: number | null; teachingProgramId: number | null; programId: number | null }>,
  faculties: [{ id: '10', departmentId: 6 }], userDepartmentId: 6, userProgramId: null as number | null,
  isLoading: false, facultyActionSlotId: null, canManageScheduleFaculty: () => true,
  activeSemester: { id: 4 },
  checkFacultyConflict: () => null, handleBulkFacultyAssign: vi.fn(),
  handleRemoveFacultyFromClass: vi.fn(), handleFacultyAssignmentDone: vi.fn(),
};
const syncScheduler = () => {
  scheduler.schedules = payload.schedules.map((row) => ({
    id: String(row.id), departmentId: row.department_id, courseId: String(row.course_id),
    sectionId: String(row.section_id), semesterId: row.semester_id, splitGroupId: row.split_group_id,
    programId: row.section.program_id ?? row.program_id,
    status: row.status, facultyAssignmentDone: row.faculty_assignment_done,
    instructorAssignmentVisible: row.instructor_assignment_visible,
  }));
  scheduler.subjects = payload.subjects.map((row) => ({
    id: String(row.id), teachingDepartmentId: row.teaching_department_id,
    category: row.course_category, departmentId: row.department_id,
    teachingProgramId: row.teaching_program_id, programId: row.program_id,
  }));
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
  patch.mockImplementation((_url: string, body: { faculty_id: number | null }) => Promise.resolve({
    data: { schedule: { ...payload.schedules[0], faculty_id: body.faculty_id, faculty: body.faculty_id ? faculty : null } },
  }));
  scheduler.handleBulkFacultyAssign.mockResolvedValue(false);
  scheduler.handleRemoveFacultyFromClass.mockResolvedValue(false);
  scheduler.handleFacultyAssignmentDone.mockResolvedValue(false);
  scheduler.userProgramId = null;
  syncScheduler(); useScheduler.mockReturnValue(scheduler);
});
afterEach(cleanup);

const openDepartment = async (code = 'CLIS') => {
  fireEvent.click(await screen.findByRole('button', { name: `View ${code} timetable` }));
};
const expandSection = (name = 'BLIS 1A') => {
  // Sections are always open; just confirm the section rendered.
  expect(screen.getByRole('region', { name: `Section ${name}` })).toBeTruthy();
};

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
    expect(scheduler.handleFacultyAssignmentDone).not.toHaveBeenCalled();
  });
});

describe('cross-department assignment visibility', () => {
  it.each([true, false])('shows only Sociology courses in BSCD sections with explicit delegation %s', async (explicit) => {
    localStorage.setItem('user', JSON.stringify({ role: 'program_head', department_id: 6, program_id: 8 }));
    scheduler.userProgramId = 8;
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
    syncScheduler();
    render(<CrossDepartmentAssignments />);
    await openDepartment('CIT');
    expect(screen.getByRole('region', { name: 'Section BSCD 1A' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Section BAS 1A' })).toBeNull();
    expect(screen.getAllByText('SCC 1')).toHaveLength(1);
    expect(screen.queryByText('CD 1')).toBeNull();
    expect(screen.getByText('1 of 1 classes assigned')).toBeTruthy();
    expect(autoAssign.mock.calls.at(-1)?.[0].schedules.map((row: { id: string }) => row.id)).toEqual(['2', '3']);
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
  it('rejects hidden timetable rows while the assignment workspace is refreshing', async () => {
    syncScheduler();
    // Initial data already revoked access while the independently loaded list is still old.
    scheduler.schedules[0].instructorAssignmentVisible = false;
    render(<CrossDepartmentAssignments />);
    await openDepartment();
    expect(autoAssign.mock.calls.at(-1)?.[0].schedules).toEqual([]);
    expect((screen.getByRole('button', { name: 'Done Assigning' }) as HTMLButtonElement).disabled).toBe(true);
    const modal = autoAssign.mock.calls.at(-1)?.[0];
    await act(async () => {
      expect(await modal.onAssign([{ scheduleIds: ['1'], facultyId: '10' }])).toBe(false);
      expect(await modal.onRemoveAssignment(['1'])).toBe(false);
    });
    expect(scheduler.handleBulkFacultyAssign).not.toHaveBeenCalled();
    expect(scheduler.handleRemoveFacultyFromClass).not.toHaveBeenCalled();
  });

  it('offers no bulk actions while the source timetable awaits VPAA approval', async () => {
    payload.schedules[0].status = 'submitted'; syncScheduler();
    render(<CrossDepartmentAssignments />);
    await screen.findByText('No approved classes yet.');
    expect(screen.queryByRole('button', { name: 'Done Assigning' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Assign' })).toBeNull();
    expect(scheduler.handleFacultyAssignmentDone).not.toHaveBeenCalled();
  });

  it('offers only approved rows from a mixed timetable and rejects retained row mutations', async () => {
    payload.schedules[0].status = 'submitted';
    payload.schedules.push(schedule(2, { status: 'approved', section_id: 32, section: { section_name: 'BLIS 1B' } }));
    syncScheduler();
    render(<CrossDepartmentAssignments />);
    await openDepartment();
    expect((screen.getByRole('button', { name: 'Assign' }) as HTMLButtonElement).disabled).toBe(false);
    const modal = autoAssign.mock.calls.at(-1)?.[0];
    expect(modal.schedules.map((row: { id: string }) => row.id)).toEqual(['2']);
    // The list is auto-saved per offering department, apart from Schedule Management's list.
    expect(modal.draftScope).toEqual({ semesterId: 4, departmentId: 6, context: 'cross_department:7' });
    await act(async () => {
      expect(await modal.onAssign([{ scheduleIds: ['1'], facultyId: '10' }])).toBe(false);
      expect(await modal.onRemoveAssignment(['1'])).toBe(false);
      await modal.onAssign([{ scheduleIds: ['2'], facultyId: '10' }]);
    });
    expect(scheduler.handleRemoveFacultyFromClass).not.toHaveBeenCalled();
    expect(scheduler.handleBulkFacultyAssign).toHaveBeenCalledExactlyOnceWith([{ scheduleIds: ['2'], facultyId: '10' }]);
  });

  it('preserves Done Assigning for a fully approved assigned timetable', async () => {
    payload.schedules[0].status = 'approved'; syncScheduler();
    render(<CrossDepartmentAssignments />);
    await openDepartment();
    fireEvent.click(screen.getByRole('button', { name: 'Done Assigning' }));
    await waitFor(() => expect(scheduler.handleFacultyAssignmentDone).toHaveBeenCalledExactlyOnceWith(true, ['1']));
  });

  it.each([false, true])('excludes finalized classes from completion updates when the editable class is done: %s', async (done) => {
    payload.schedules = [
      schedule(1, { status: 'finalized', faculty_assignment_done: true }),
      schedule(2, { section_id: 32, section: { section_name: 'BLIS 1B' }, faculty_assignment_done: done }),
      schedule(3, { day: 'Wednesday' }),
    ];
    syncScheduler();
    render(<CrossDepartmentAssignments />);
    await openDepartment();
    expect(screen.getByRole('region', { name: 'Section BLIS 1A' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: done ? 'Reassignment' : 'Done Assigning' }));
    await waitFor(() => expect(scheduler.handleFacultyAssignmentDone).toHaveBeenCalledExactlyOnceWith(!done, ['2']));
  });

  it('uses the refreshed staffing state when an instructor is archived after completion', async () => {
    scheduler.handleFacultyAssignmentDone.mockImplementationOnce(async () => {
      payload.schedules = [schedule(1, { faculty_id: null, faculty: null, faculty_assignment_done: false })];
      syncScheduler();
      return true;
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
