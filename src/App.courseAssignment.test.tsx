import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('./lib/api', () => ({ default: { get } }));
vi.mock('./context/ToastContext', () => ({ useToast: () => ({ toast: { error: vi.fn() } }) }));
vi.mock('./lib/liveUpdates', () => ({ LIVE_UPDATE_EVENT: 'wicars:live-update' }));
vi.mock('./pages/LoginPage', () => ({ default: () => null }));
vi.mock('./pages/vpaa/archive/ModuleArchiveTabs', () => ({ default: () => null }));
vi.mock('./pages/vpaa/archive/ArchiveRedirect', () => ({ default: () => null }));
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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('loads Course Assignment independently of sidebar status and relocks after a term switch', async () => {
  const user = {
    id: 1, role: 'secretary', department_id: 1, scheduling_ready: true,
    department_program_count: 2,
    permissions: ['schedule.view', 'schedule.assign_instructor', 'schedule.assign_instructor_cross_department'],
  };
  let approved = true;
  let releaseStatus!: () => void;
  const statusReady = new Promise<void>((resolve) => { releaseStatus = resolve; });
  get.mockImplementation(async (url: string) => {
    if (url === '/me') return { data: user };
    if (url === '/course-teaching-assignments') {
      return { data: { current_department_id: 1, courses: [], cross_department_unlocked: approved } };
    }
    if (url === '/departments/1/schedule-status') {
      await statusReady;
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
  expect(await screen.findByRole('heading', { name: 'Course Teaching' }, { timeout: 5000 })).toBeTruthy();
  expect(get.mock.calls.filter(([path]) => path === '/course-teaching-assignments')).toHaveLength(1);
  expect(get.mock.calls.filter(([path]) => path === '/departments/1/schedule-status')).toHaveLength(1);
  await act(async () => releaseStatus());
  await waitFor(() => expect(assignmentLink().hasAttribute('aria-disabled')).toBe(false));

  approved = false;
  act(() => window.dispatchEvent(new CustomEvent('wicars:live-update', { detail: { topics: ['settings'] } })));
  expect(assignmentLink().getAttribute('aria-disabled')).toBe('true');
  expect(screen.queryByRole('heading', { name: 'Course Teaching' })).toBeNull();
  expect(await screen.findByRole('heading', { name: 'Course Assignment is Locked' })).toBeTruthy();

  approved = true;
  act(() => window.dispatchEvent(new CustomEvent('wicars:live-update', { detail: { topics: ['approvals'] } })));
  expect(await screen.findByRole('heading', { name: 'Course Teaching' })).toBeTruthy();
  await waitFor(() => expect(assignmentLink().hasAttribute('aria-disabled')).toBe(false));
});

it('stops VPAA deep links at the department assignment boundary', async () => {
  const user = {
    id: 2, role: 'vpaa', department_id: null, scheduling_ready: true,
    permissions: ['schedule.view', 'schedule.assign_instructor', 'schedule.assign_instructor_cross_department'],
  };
  localStorage.clear();
  sessionStorage.clear();
  sessionStorage.setItem('token', 'vpaa-assignment-test');
  sessionStorage.setItem('user', JSON.stringify(user));
  get.mockClear();
  get.mockImplementation(async (url: string) => url === '/me' ? { data: user } : { data: [] });
  // React Router builds a Node Request from jsdom's AbortSignal during popstate navigation.
  vi.stubGlobal('Request', class extends Request {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(input, { ...init, signal: undefined });
    }
  });
  const { default: App } = await import('./App');
  render(<App />);

  for (const [path, title] of [
    ['/program_head/instructor-assignment?department=7', 'Instructor Assignment is Locked'],
    ['/director/cross-department-assignments', 'Cross-Department is Locked'],
    ['/secretary/course-teaching-assignments', 'Course Assignment is Locked'],
  ]) {
    await act(async () => {
      window.history.replaceState(window.history.state, '', path);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
    expect(screen.getByText('Assignment workspaces are available to accounts assigned to a department.')).toBeTruthy();
  }
  expect(window.location.pathname).toBe('/secretary/course-assignments');
  expect(get.mock.calls.some(([url]) => ['/instructor-assignments', '/course-teaching-assignments', '/initial-data'].includes(url))).toBe(false);
});
