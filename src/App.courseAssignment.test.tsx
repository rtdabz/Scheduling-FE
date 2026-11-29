import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('./lib/api', () => ({ default: { get } }));
vi.mock('./context/ToastContext', () => ({ useToast: () => ({ toast: { error: vi.fn() } }) }));
vi.mock('./lib/liveUpdates', () => ({ LIVE_UPDATE_EVENT: 'wicars:live-update' }));
vi.mock('./pages/LoginPage', () => ({ default: () => null }));
vi.mock('./pages/vpaa/archive/ModuleArchiveTabs', () => ({ default: () => null }));
vi.mock('./pages/vpaa/archive/ArchiveRedirect', () => ({ default: () => null }));
vi.mock('./pages/ClassSchedules/CourseTeachingAssignments', () => ({
  default: () => <h1>Manage course delegations</h1>,
}));
vi.mock('./components/layout/AppLayout', async () => {
  const { Suspense } = await import('react');
  const { Outlet } = await import('react-router-dom');
  const { default: Sidebar } = await import('./components/layout/Sidebar');
  const { secretaryNav } = await import('./navigation/secretaryNav');
  return {
    default: () => (
      <Suspense>
        <Sidebar isOpen onClose={() => {}} navItems={secretaryNav} />
        <Outlet />
      </Suspense>
    ),
  };
});

afterEach(cleanup);

it('relocks the open Course Assignment page and its sidebar link after a term switch', async () => {
  const user = {
    id: 1, role: 'secretary', department_id: 1, scheduling_ready: true,
    department_program_count: 2,
    permissions: ['schedule.view', 'schedule.assign_instructor', 'schedule.assign_instructor_cross_department'],
  };
  let approved = true;
  get.mockImplementation(async (url: string) => {
    if (url === '/me') return { data: user };
    if (url === '/departments/1/schedule-status') {
      return { data: { department_id: 1, department_name: 'CAS', sections: [], cross_department_unlocked: approved } };
    }
    return { data: [] };
  });
  localStorage.clear();
  sessionStorage.clear();
  sessionStorage.setItem('token', 'course-assignment-test');
  sessionStorage.setItem('user', JSON.stringify(user));
  window.history.replaceState(null, '', '/secretary/course-assignments');
  const { default: App } = await import('./App');
  render(<App />);

  const assignmentLink = () => screen.getByRole('link', { name: 'Course Assignment' });
  expect(await screen.findByRole('heading', { name: 'Manage course delegations' })).toBeTruthy();
  expect(assignmentLink().hasAttribute('aria-disabled')).toBe(false);

  approved = false;
  act(() => window.dispatchEvent(new CustomEvent('wicars:live-update', { detail: { topics: ['settings'] } })));
  expect(assignmentLink().getAttribute('aria-disabled')).toBe('true');
  expect(screen.queryByRole('heading', { name: 'Manage course delegations' })).toBeNull();
  expect(await screen.findByRole('heading', { name: 'Course Assignment is Locked' })).toBeTruthy();

  approved = true;
  act(() => window.dispatchEvent(new CustomEvent('wicars:live-update', { detail: { topics: ['approvals'] } })));
  expect(await screen.findByRole('heading', { name: 'Manage course delegations' })).toBeTruthy();
  await waitFor(() => expect(assignmentLink().hasAttribute('aria-disabled')).toBe(false));
});
