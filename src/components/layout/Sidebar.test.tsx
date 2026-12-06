import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Sidebar from './Sidebar';
import { deanNav } from '../../navigation/deanNav';
import { vpaaNav } from '../../navigation/vpaaNav';
import api from '../../lib/api';
import { LIVE_UPDATE_EVENT } from '../../lib/liveUpdates';

vi.mock('../../lib/api', () => ({ default: { get: vi.fn() } }));
vi.mock('../../lib/currentUser', () => ({ fetchCurrentUser: async () => null }));
vi.mock('../../lib/pagePrefetch', () => ({ prefetchPage: vi.fn() }));
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast: { warning: vi.fn() } }) }));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function renderSidebar(role: 'dean' | 'vpaa') {
  localStorage.setItem('user', JSON.stringify({ id: 1, role, department_id: role === 'dean' ? 2 : null }));
  render(<MemoryRouter><Sidebar isOpen onClose={() => {}} navItems={role === 'dean' ? deanNav : vpaaNav} /></MemoryRouter>);
}

it.each([
  ['program_head', 'Bachelor in Elementary Education'],
  ['dean', 'Program: Bachelor in Elementary Education'],
])('shows the correct program name in the sidebar for %s', async (role, expected) => {
  vi.mocked(api.get).mockResolvedValue({ data: [] });
  localStorage.setItem('user', JSON.stringify({
    id: 1,
    role,
    program: { code: 'BEED', name: 'Bachelor in Elementary Education' },
  }));

  await act(async () => {
    render(<MemoryRouter><Sidebar isOpen onClose={() => {}} navItems={[]} /></MemoryRouter>);
  });

  expect(screen.getByTitle('BEED — Bachelor in Elementary Education').textContent).toBe(expected);
});

it.each(['dean', 'vpaa'] as const)('shows the %s badge before the group is opened and clears it after a live update', async (role) => {
  let serverCount = { count: 1, approval_badge_count: 2 };
  vi.mocked(api.get).mockImplementation(async (url) => ({
    data: url === '/schedules/pending-department-count' ? serverCount : [],
  }));
  renderSidebar(role);

  const parent = screen.getByRole('button', { name: /^Academic Scheduling/ });
  expect(await within(parent).findByTitle('2 pending schedule approvals')).toBeTruthy();
  fireEvent.click(parent);
  const approval = screen.getByRole('link', { name: /^Schedule Approval/ });
  expect(within(approval).getByTitle('2 pending schedule approvals').textContent).toContain('2');
  expect(within(parent).queryByTitle('2 pending schedule approvals')).toBeNull();

  serverCount = { count: 0, approval_badge_count: 0 };
  fireEvent(window, new CustomEvent(LIVE_UPDATE_EVENT, { detail: { topics: ['approvals'] } }));
  await waitFor(() => expect(within(approval).queryByTitle('2 pending schedule approvals')).toBeNull());
});

it('refreshes the badge in a visible tab when the live connection is unavailable', async () => {
  vi.useFakeTimers();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  let count = 0;
  vi.mocked(api.get).mockImplementation(async (url) => ({
    data: url === '/schedules/pending-department-count' ? { count, approval_badge_count: count } : [],
  }));
  renderSidebar('dean');
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.queryByTitle('1 pending schedule approval')).toBeNull();
  count = 1;
  await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
  expect(screen.getByTitle('1 pending schedule approval')).toBeTruthy();
});
