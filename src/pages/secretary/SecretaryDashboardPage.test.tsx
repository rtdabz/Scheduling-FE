import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../context/ToastContext';
import api from '../../lib/api';
import { clearDataCache } from '../../lib/dataCache';
import Rooms from '../shared/Rooms';
import SecretaryDashboardPage from './SecretaryDashboardPage';

vi.mock('../../lib/api', () => ({ default: { get: vi.fn(() => new Promise(() => {})) } }));
vi.mock('../vpaa/calendar/DashboardGantt', () => ({
  default: ({ schedules }: { schedules: { section_id: number }[] }) => (
    <div data-testid="dashboard-timetable">{schedules.map(schedule => schedule.section_id).join(',')}</div>
  ),
}));

afterEach(cleanup);
beforeEach(() => {
  clearDataCache();
  sessionStorage.clear();
  localStorage.clear();
  vi.mocked(api.get).mockClear();
});

const roles = ['secretary', 'director', 'program_head'] as const;
const cases = roles.flatMap(role => (['overview', 'progress'] as const).map(tab => ({ role, tab })));

it.each(cases)('loads the $role skeleton for the requested $tab tab', ({ role, tab }) => {
  localStorage.setItem('user', JSON.stringify({
    id: 8, role, department_id: 6, permissions: ['schedule.view', 'schedule.assign_instructor'],
  }));
  const { container } = render(
    <MemoryRouter initialEntries={[`/?tab=${tab}`]}><ToastProvider><SecretaryDashboardPage role={role} /></ToastProvider></MemoryRouter>,
  );
  expect(container.querySelector(`[data-skeleton="panel-${tab}"]`)).toBeTruthy();
  expect(!!container.querySelector('[data-skeleton="timetable"]')).toBe(tab === 'overview');
});

it('keeps the restricted office overview free of a timetable', () => {
  localStorage.setItem('user', JSON.stringify({ id: 8, role: 'secretary', department_id: 6, permissions: [] }));
  const { container } = render(<MemoryRouter><ToastProvider><SecretaryDashboardPage /></ToastProvider></MemoryRouter>);
  expect(container.querySelector('[data-skeleton="panel-overview"]')).toBeTruthy();
  expect(container.querySelector('[data-skeleton="timetable"]')).toBeNull();
});

it.each(roles)('shows a compact alert header and opens room reassignment for %s', async role => {
  localStorage.setItem('user', JSON.stringify({
    id: 8, role, department_id: 6, program_id: 8, permissions: ['schedule.view'],
  }));
  const meeting = {
    section: 'HM 1A', day: 'Monday', start_time: '08:00', end_time: '09:00', mode: 'on-site',
    meeting_type: 'laboratory', status: 'draft', needs_attention: true,
  };
  const schedules = [
    { ...meeting, id: 11, course: 'HM 101', room: 'HM 205', attention_reason: 'Room unavailable' },
    { ...meeting, id: 12, course: 'HM 102', room: 'Room TBA', attention_reason: 'Room required' },
  ];
  const recovery = {
    semester_id: 1, semesters: [], rooms: [], pending_count: 2, room_tba_count: 1,
    cases: [{ id: 2, semester_id: 1, semester_label: '2026-2027 1st', room_code: 'HM 205', meeting_count: 1, reason: 'Maintenance', schedule_ids: [11] }],
    new_rooms: [{ room_code: 'Lab 2' }],
  };
  await vi.mocked(api.get).withImplementation((url, config) => {
    if (url === '/initial-data') return Promise.resolve({ data: { active_semester: { id: 1 } } });
    if (url === '/room-recovery') {
      const params = config?.params as { include_schedules?: number } | undefined;
      return Promise.resolve({ data: { ...recovery, schedules: params?.include_schedules ? schedules : [] } });
    }
    if (url === '/program-rooms') return Promise.resolve({ data: { data: { rooms: [] } } });
    return new Promise(() => {});
  }, async () => {
    render(
      <MemoryRouter initialEntries={[`/${role}/dashboard`]}>
        <ToastProvider>
          <Routes>
            <Route path={`/${role}/dashboard`} element={<SecretaryDashboardPage role={role} />} />
            <Route path={`/${role}/facilities`} element={<Rooms />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>,
    );

    const section = await screen.findByRole('region', { name: 'Room and Laboratory Alerts' });
    const banner = within(section);
    expect(banner.getByRole('heading', { name: 'Room and Laboratory Alerts' })).toBeTruthy();
    const viewAll = banner.getByRole('link', { name: 'View All' });
    expect(banner.getAllByRole('link')).toEqual([viewAll]);
    expect(banner.queryByRole('button')).toBeNull();
    expect(section.textContent).not.toMatch(/\d|Room TBA|Recently added rooms|Maintenance/);

    fireEvent.click(viewAll);
    const dialog = within(await screen.findByRole('dialog', { name: 'Reassign Room Schedule' }));
    expect(await dialog.findByText('HM 101')).toBeTruthy();
    expect(dialog.getByText('HM 102')).toBeTruthy();
  });
});

it('shows only the Program Head’s own sections in the dashboard timetable', async () => {
  localStorage.setItem('user', JSON.stringify({
    id: 8, role: 'program_head', department_id: 6, program_id: 8, permissions: ['schedule.view'],
  }));
  const meeting = { department_id: 6, semester_id: 1, day: 'Monday', start_time: '08:00', end_time: '09:00', status: 'approved' };
  vi.mocked(api.get).mockResolvedValueOnce({ data: {
    active_semester: { id: 1 },
    sections: [{ id: 10, department_id: 6, program_id: 8 }, { id: 11, department_id: 6, program_id: 9 }],
    schedules: [{ ...meeting, id: 20, section_id: 10 }, { ...meeting, id: 21, section_id: 11 }],
  } });

  render(<MemoryRouter><ToastProvider><SecretaryDashboardPage role="program_head" /></ToastProvider></MemoryRouter>);

  expect((await screen.findByTestId('dashboard-timetable')).textContent).toBe('10');
  expect(api.get).toHaveBeenCalledWith('/initial-data', { params: expect.objectContaining({ schedule_scope: 'program' }) });
});

it('opens Schedules from the Program Head dashboard timetable', async () => {
  localStorage.setItem('user', JSON.stringify({
    id: 8, role: 'program_head', department_id: 6, program_id: 8, permissions: ['schedule.view'],
  }));
  vi.mocked(api.get).mockResolvedValueOnce({ data: { active_semester: { id: 1 } } });

  render(
    <MemoryRouter initialEntries={['/program_head/dashboard']}>
      <Routes>
        <Route path="/program_head/dashboard" element={<ToastProvider><SecretaryDashboardPage role="program_head" /></ToastProvider>} />
        <Route path="/program_head/schedules" element={<h1>Schedules</h1>} />
        <Route path="/program_head/schedule-management" element={<h1>Schedule Management</h1>} />
      </Routes>
    </MemoryRouter>,
  );

  fireEvent.click(await screen.findByRole('button', { name: 'View full timetable' }));
  expect(screen.getByRole('heading', { name: 'Schedules' })).toBeTruthy();
});
