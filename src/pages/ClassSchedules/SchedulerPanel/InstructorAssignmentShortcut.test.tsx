import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import SchedulerPanel from './index';
import { useScheduler } from './hooks/useScheduler';

vi.mock('./hooks/useScheduler', () => ({ useScheduler: vi.fn() }));
vi.mock('../../../hooks/useWorkflowGuide', () => ({ useWorkflowGuide: vi.fn() }));
vi.mock('./hooks/useGenerationRun', () => ({ GenerationRunProvider: ({ children }: { children: ReactNode }) => children }));
vi.mock('./TopBar', () => ({ default: () => null }));
vi.mock('./CourseBank', () => ({ default: () => null, isCourseBankAvailable: () => false }));
vi.mock('./TimetableGrid', () => ({ default: () => null }));
vi.mock('./PrintSchedule', () => ({ default: () => null }));
vi.mock('./Modals/DropModal', () => ({ default: () => null }));
vi.mock('./Modals/FacultyModal', () => ({ default: () => null }));
vi.mock('./Modals/SubmitApprovalModal', () => ({ default: () => null }));
vi.mock('./Modals/WithdrawSubmissionModal', () => ({ default: () => null }));
vi.mock('./Modals/RoomViewModal', () => ({ default: () => null }));
vi.mock('./Modals/ClearAllModal', () => ({ default: () => null }));
vi.mock('../../../components/rooms/RoomReassignmentPanel', () => ({ default: () => null }));
vi.mock('./Modals/AutoAssignModal', () => ({
  default: ({ isOpen, onClose, schedules }: { isOpen: boolean; onClose: () => void; schedules: { id: string }[] }) => (
    isOpen && <div role="dialog" aria-label="Assign Instructors">
      <p>{schedules.map((schedule) => schedule.id).join(', ')}</p>
      <button onClick={onClose}>Close</button>
    </div>
  ),
}));

function LocationSearch() {
  return <output>{useLocation().search}</output>;
}

afterEach(cleanup);

it('opens local staffing when approved rows are ready and consumes the shortcut on close', () => {
  const scheduler = {
    isLoading: true,
    currentStatus: 'faculty_assignment',
    schedulingReady: true,
    activeSemester: { id: 1, semester: '1st', academic_year: '2026-2027' },
    userProgramId: 3,
    selectedSectionId: '1',
    sections: [{ id: '1', departmentId: 6, programId: 3, yearLevel: 1 }],
    schedules: [
      { id: 'local', departmentId: 6, programId: 9, sectionId: '1', courseId: '1', status: 'faculty_assignment' },
      { id: 'handed-away', departmentId: 6, programId: 3, sectionId: '1', courseId: '2', status: 'faculty_assignment' },
    ],
    subjects: [
      { id: '1', category: 'minor', departmentId: 6 },
      { id: '2', category: 'minor', departmentId: 6, teachingDepartmentId: 7 },
    ],
    departments: [],
    canManageScheduleFaculty: () => true,
  };
  vi.mocked(useScheduler).mockImplementation(() => scheduler as unknown as ReturnType<typeof useScheduler>);

  const workspace = (
    <MemoryRouter initialEntries={['/program_head/schedule-management?assign=instructors&view=grid']}>
      <SchedulerPanel />
      <LocationSearch />
    </MemoryRouter>
  );
  const { rerender } = render(workspace);
  expect(screen.queryByRole('dialog', { name: 'Assign Instructors' })).toBeNull();

  scheduler.isLoading = false;
  rerender(<MemoryRouter initialEntries={['/program_head/schedule-management?assign=instructors&view=grid']}>
    <SchedulerPanel /><LocationSearch />
  </MemoryRouter>);
  expect(screen.getByRole('dialog', { name: 'Assign Instructors' }).textContent).toContain('local');
  expect(screen.queryByText(/handed-away/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.getByText('?view=grid')).toBeTruthy();
  expect(screen.queryByRole('dialog', { name: 'Assign Instructors' })).toBeNull();
});
