import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  storeSignInSession: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  default: {
    get: (...args: unknown[]) => mocks.apiGet(...args),
    post: (...args: unknown[]) => mocks.apiPost(...args),
  },
}));

vi.mock('../lib/authSession', () => ({
  storeSignInSession: (...args: unknown[]) => mocks.storeSignInSession(...args),
}));

import DemoAccessPage from './DemoAccessPage';

const DIRECTORY = {
  accounts: [
    { id: 1, name: 'Elena Secretary', role: 'secretary', department_id: 10, program: null },
    { id: 2, name: 'Marco Secretary', role: 'secretary', department_id: 20, program: null },
    { id: 3, name: 'Patricia Head', role: 'program_head', department_id: 10, program: { code: 'BSIT', name: 'BS Information Technology' } },
    { id: 4, name: 'Carlos Dean', role: 'dean', department_id: 10, program: null },
    { id: 5, name: 'Diana Director', role: 'director', department_id: 20, program: null },
    { id: 6, name: 'Victor VPAA', role: 'vpaa', department_id: null, program: null },
  ],
  departments: [
    {
      id: 10,
      code: 'CITE',
      name: 'College of Information Technology',
      curriculum: { name: 'BSIT 2024 Curriculum', code: 'BSIT-2024' },
      active_curricula: 1,
      sections_by_year: [5, 5, 5, 5] as [number, number, number, number],
      room_counts: { lecture: 4, laboratory: 3 },
    },
    {
      id: 20,
      code: 'CBA',
      name: 'College of Business Administration',
      curriculum: { name: 'BSBA 2024 Curriculum', code: 'BSBA-2024' },
      active_curricula: 1,
      sections_by_year: [5, 5, 5, 5] as [number, number, number, number],
      room_counts: { lecture: 5, laboratory: 1 },
    },
  ],
  shared_rooms: 2,
  semester: { academic_year: '2026-2027', semester: '1st' as const },
};

function LocationProbe() {
  const location = useLocation();
  return <p data-testid="location">{location.pathname}</p>;
}

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/demo']}>
      <Routes>
        <Route path="/demo" element={<DemoAccessPage />} />
        <Route path="/secretary/dashboard" element={<LocationProbe />} />
        <Route path="/director/dashboard" element={<LocationProbe />} />
        <Route path="/dashboard" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>
  );

describe('DemoAccessPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.apiGet.mockResolvedValue({ data: DIRECTORY });
  });

  afterEach(() => {
    cleanup();
  });

  it('renders branding, segmented navigation, role grid, and compact demo snapshot', async () => {
    renderPage();

    expect(await screen.findByText('DEMO Secretary (College of Information Technology)')).toBeTruthy();
    expect(screen.queryByText('Elena Secretary')).toBeNull();
    expect(screen.getByText('TCCSched')).toBeTruthy();
    expect(screen.getByText('Demo access').getAttribute('aria-current')).toBe('page');
    expect(screen.getByText('Sign in')).toBeTruthy();

    for (const label of ['Secretary', 'Program Head', 'Dean', 'Director', 'VPAA']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }

    expect(screen.getByText('BSIT 2024 Curriculum')).toBeTruthy();
    expect(screen.getByText('First semester · 2026-2027')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Continue as Secretary/i })).toBeTruthy();
  });

  it('updates department, account, and snapshot when switching department or role', async () => {
    renderPage();

    await screen.findByText('DEMO Secretary (College of Information Technology)');

    const deptSelect = screen.getByLabelText('Department') as HTMLSelectElement;
    fireEvent.change(deptSelect, { target: { value: '20' } });

    expect(screen.getByText('DEMO Secretary (College of Business Administration)')).toBeTruthy();
    expect(screen.getByText('BSBA 2024 Curriculum')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /VPAA/i }));

    expect(screen.getByText('DEMO VPAA')).toBeTruthy();
    expect(screen.queryByLabelText('Department')).toBeNull();
    expect(screen.getByRole('button', { name: /Continue as VPAA/i })).toBeTruthy();
  });

  it.each(['secretary', 'program_head', 'dean'])('opens the chosen %s account within one department', async (role) => {
    const account = DIRECTORY.accounts.find((item) => item.role === role)!;
    mocks.apiGet.mockResolvedValue({
      data: { ...DIRECTORY, accounts: [account, { ...account, id: 42, name: 'Second account' }] },
    });
    mocks.apiPost.mockRejectedValue(new Error('Offline'));
    renderPage();

    const select = await screen.findByLabelText('Account');
    fireEvent.change(select, { target: { value: '42' } });
    expect(select).toHaveProperty('value', '42');
    expect(screen.queryByText('Second account')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('DEMO ');
    fireEvent.click(screen.getByRole('button', { name: /Continue as/ }));
    await screen.findByRole('alert');
    expect(mocks.apiPost).toHaveBeenCalledWith('/demo/session', { account_id: 42 });
  });

  it('uses the selected available role from the mobile dropdown to open a workspace', async () => {
    mocks.apiGet.mockResolvedValue({
      data: { ...DIRECTORY, accounts: DIRECTORY.accounts.filter(({ role }) => role !== 'director') },
    });
    mocks.apiPost.mockResolvedValue({
      data: { token: 'demo-token', user: { id: 6, name: 'Victor VPAA', role: 'vpaa' } },
    });
    renderPage();

    const roleSelect = (await screen.findByRole('combobox', { name: 'Select a role' })) as HTMLSelectElement;
    expect(roleSelect.value).toBe('secretary');
    expect(Array.from(roleSelect.options, (option) => option.value)).toEqual([
      'secretary', 'program_head', 'dean', 'vpaa',
    ]);

    fireEvent.change(roleSelect, { target: { value: 'vpaa' } });
    expect(screen.getByText('DEMO VPAA')).toBeTruthy();
    expect(screen.queryByLabelText('Department')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Continue as VPAA/i }));
    expect((await screen.findByTestId('location')).textContent).toBe('/dashboard');
    expect(mocks.apiPost).toHaveBeenCalledWith('/demo/session', { account_id: 6 });
  });

  it('opens the selected demo workspace and navigates to its dashboard', async () => {
    mocks.apiPost.mockResolvedValue({
      data: {
        token: 'demo-token',
        user: { id: 1, name: 'Elena Secretary', role: 'secretary' },
      },
    });

    renderPage();
    await screen.findByText('DEMO Secretary (College of Information Technology)');

    fireEvent.click(screen.getByRole('button', { name: /Continue as Secretary/i }));

    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith('/demo/session', { account_id: 1 });
      expect(mocks.storeSignInSession).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('location').textContent).toBe('/secretary/dashboard');
    });
  });

  it('displays an error when entering the demo workspace fails', async () => {
    mocks.apiPost.mockRejectedValue(new Error('Network error'));

    renderPage();
    await screen.findByText('DEMO Secretary (College of Information Technology)');

    fireEvent.click(screen.getByRole('button', { name: /Continue as Secretary/i }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Unable to open the demo workspace. Please try again.');
  });
});
