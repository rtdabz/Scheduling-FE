import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const { get, post, confirm, toast } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  confirm: vi.fn(),
  // Stable like the real memoized context, so effects keyed on it do not rerun every render.
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock('../../lib/api', () => ({
  default: {
    get,
    post,
    put: vi.fn().mockResolvedValue({ data: {} }),
    delete: vi.fn().mockResolvedValue({ data: {} }),
  },
}));

vi.mock('../../context/ToastContext', () => ({
  useToast: () => ({ toast, confirm }),
}));
vi.mock('../../lib/currentUser', () => ({ fetchCurrentUser: vi.fn(async () => JSON.parse(sessionStorage.getItem('user')!)) }));

import RoomRequests from './RoomRequests';
import { clearDataCache, getCachedData, isCacheFresh, setCachedData } from '../../lib/dataCache';
import { resetTimeGrid } from '../../lib/timeGrid';
import { LIVE_UPDATE_EVENT, publishLiveTopics, stopLiveUpdates } from '../../lib/liveUpdates';
import type { RoomBorrowingStatus, RoomOccupancyBlock, RoomRequest } from '../../lib/roomRequests';
import { notificationLink } from '../../lib/notificationLink';

const SEMESTER = { id: 7, academic_year: '2026-2027', semester: '1st', is_active: true };
const CACHE_KEY = 'page:rooms:room-requests:1';

type Occupancy = { occupied: RoomOccupancyBlock[]; schedules: unknown[]; borrowing?: RoomBorrowingStatus };

const occupancyOf = (occupied: RoomOccupancyBlock[] = [], schedules: unknown[] = []): Occupancy => ({ occupied, schedules });

const request = (overrides: Partial<RoomRequest> & { id: number }): RoomRequest => ({
  status: 'pending',
  purpose: 'Lecture overflow',
  review_remarks: null,
  room: { id: 101, room_code: 'NEE 201', building: 'NEE', room_type: 'lecture', department_id: 1 },
  academic_semester: SEMESTER,
  requesting_department: { id: 2, code: 'CCJPS', name: 'CCJPS' },
  owner_department: { id: 1, code: 'CAS', name: 'CAS' },
  requester: { id: 20, name: 'CCJPS Secretary' },
  reviewer: null,
  reviewed_at: null,
  created_at: '2026-10-30T08:00:00+08:00',
  windows: [{ day: 'Monday', start_time: '07:00', end_time: '08:30' }],
  ...overrides,
});

let requestList: RoomRequest[];
let activeSemester: typeof SEMESTER;
let occupancy: (roomId: number, params?: { semester_id?: number }) => Promise<{ data: Occupancy }>;

const renderPage = (entry = '/') => render(
  <MemoryRouter initialEntries={[entry]}>
    <RoomRequests />
  </MemoryRouter>,
);

const openRequestForm = async (beforeOpen?: () => void) => {
  renderPage('/?room=102');
  await screen.findByRole('button', { name: /Request Room/i });
  await waitFor(() => expect((screen.getByRole('button', { name: /Request Room/i }) as HTMLButtonElement).disabled).toBe(false));
  beforeOpen?.();
  fireEvent.click(screen.getByRole('button', { name: /Request Room/i }));
  return screen.findByRole('dialog', { name: 'Request Room' });
};

const openPicker = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /Choose Schedule/ }));
  return screen.findByRole('dialog', { name: 'Choose Schedule' });
};

const confirmButton = (picker: HTMLElement) =>
  within(picker).getByRole('button', { name: /Confirm Schedule/ }) as HTMLButtonElement;

describe('RoomRequests', () => {
  beforeEach(() => {
    clearDataCache();
    resetTimeGrid();
    localStorage.clear();
    sessionStorage.clear();
    sessionStorage.setItem('user', JSON.stringify({
      id: 10,
      role: 'secretary',
      department_id: 1, // CAS
      permissions: ['room.request', 'room.review_requests'],
    }));
    post.mockReset();
    confirm.mockReset().mockResolvedValue(true);

    requestList = [
      request({ id: 1 }),
      request({
        id: 2,
        requesting_department: { id: 1, code: 'CAS', name: 'CAS' },
        owner_department: { id: 2, code: 'CCJPS', name: 'CCJPS' },
        room: { id: 102, room_code: 'BUILDING 9-101', building: 'Building 9', room_type: 'lecture', department_id: 2 },
        windows: [{ day: 'Tuesday', start_time: '13:00', end_time: '14:30' }],
      }),
    ];
    occupancy = () => Promise.resolve({ data: occupancyOf() });
    activeSemester = SEMESTER;

    get.mockReset().mockImplementation((url: string, config?: { params?: Record<string, number> }) => {
      if (url === '/departments') {
        return Promise.resolve({
          data: [
            { id: 1, department_code: 'CAS', department_name: 'College of Arts and Sciences' },
            { id: 2, department_code: 'CCJPS', department_name: 'College of Criminal Justice' },
          ],
        });
      }
      if (url === '/rooms') {
        return Promise.resolve({
          data: [
            { id: 101, room_code: 'NEE 201', building: 'NEE', department_id: 1, status: 'available', room_type: 'lecture', department: { id: 1, department_code: 'CAS', department_name: 'College of Arts and Sciences' } },
            { id: 102, room_code: 'BUILDING 9-101', building: 'Building 9', department_id: 2, status: 'available', room_type: 'lecture', department: { id: 2, department_code: 'CCJPS', department_name: 'College of Criminal Justice' } },
            { id: 103, room_code: 'BUILDING 9-102', building: 'Building 9', department_id: 2, status: 'available', room_type: 'lecture', department: { id: 2, department_code: 'CCJPS', department_name: 'College of Criminal Justice' } },
          ],
        });
      }
      if (url === '/semesters/active') return Promise.resolve({ data: activeSemester });
      if (url === '/programs') return Promise.resolve({ data: [
        { id: 7, code: 'PA', name: 'Program A', department_id: 1 },
        { id: 8, code: 'PB', name: 'Program B', department_id: 1 },
      ] });
      if (url.startsWith('/initial-data')) {
        return Promise.resolve({ data: { time_grid: { opening_time: '07:00', closing_time: '19:00', slot_minutes: 30 } } });
      }
      const occupancyMatch = url.match(/^\/room-requests\/rooms\/(\d+)\/occupancy$/);
      if (occupancyMatch) return occupancy(Number(occupancyMatch[1]), config?.params);
      if (url === '/room-requests') return Promise.resolve({ data: requestList });
      return Promise.resolve({ data: [] });
    });
  });

  afterEach(() => {
    cleanup();
    stopLiveUpdates();
  });

  it('opens and closes room reassignment from the Secretary alerts button without leaving Room Requests', async () => {
    const user = JSON.parse(sessionStorage.getItem('user')!);
    sessionStorage.setItem('user', JSON.stringify({ ...user, permissions: [...user.permissions, 'schedule.view', 'schedule.update'] }));
    const originalGet = get.getMockImplementation()!;
    let pendingCount = 2;
    get.mockImplementation((url, config) => {
      if (url !== '/room-recovery') return originalGet(url, config);
      return Promise.resolve({ data: {
        cases: [], semesters: [SEMESTER], semester_id: SEMESTER.id, active_semester_id: SEMESTER.id,
        pending_count: pendingCount, rooms: [], new_rooms: [],
        schedules: config?.params?.include_schedules ? Array.from({ length: pendingCount }, (_, index) => ({
          id: index + 1, course: `IT 10${index + 1}`, section: 'IT 1A', room: 'Room TBA', mode: 'on-site',
          day: 'Monday', start_time: '07:00', end_time: '08:30', meeting_type: 'lecture',
          status: 'draft', needs_attention: true, can_reassign: true,
        })) : [],
      } });
    });

    function CurrentLocation() {
      const { pathname, search } = useLocation();
      return <div data-testid="location">{pathname}{search}</div>;
    }

    const entry = '/secretary/room-requests?source=fixture';
    render(<MemoryRouter initialEntries={[entry]}><RoomRequests /><CurrentLocation /></MemoryRouter>);
    const alerts = await screen.findByRole('button', { name: 'Room and Laboratory Alerts, 2 meetings need attention' });
    expect(alerts.textContent).toContain('2');
    expect(screen.queryByRole('region', { name: 'Room and Laboratory Alerts' })).toBeNull();
    expect(get.mock.calls.some(([url, config]) => url === '/room-recovery' && config?.params?.include_schedules === 1)).toBe(false);
    const search = screen.getByPlaceholderText('Search departments...');
    fireEvent.change(search, { target: { value: 'Criminal Justice' } });

    alerts.focus();
    fireEvent.click(alerts);
    const dialog = await screen.findByRole('dialog', { name: 'Reassign Room Schedule' });
    expect(await within(dialog).findByText('IT 101')).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe(`${entry}&recovery=open`);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close modal' }));

    expect(screen.queryByRole('dialog', { name: 'Reassign Room Schedule' })).toBeNull();
    expect(screen.getByTestId('location').textContent).toBe(entry);
    expect(document.activeElement).toBe(alerts);
    expect((search as HTMLInputElement).value).toBe('Criminal Justice');

    pendingCount = 0;
    fireEvent(window, new CustomEvent(LIVE_UPDATE_EVENT, { detail: { topics: ['schedules'] } }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Room and Laboratory Alerts/ })).toBeNull());
  });

  it.each([true, false])('opens the exact Program Head request from its notification (active: %s)', async isActive => {
    const period = isActive ? SEMESTER : { ...SEMESTER, id: 4, semester: '2nd', is_active: false };
    const linked = { ...requestList[1], academic_semester: period, status: 'rejected' as const, review_remarks: 'Room reserved for exams.' };
    sessionStorage.setItem('user', JSON.stringify({
      id: 10, role: 'program_head', department_id: 1, program_id: 7, permissions: ['room.request'],
    }));
    const originalGet = get.getMockImplementation()!;
    get.mockImplementation((url, config) => {
      if (url === '/room-requests/periods') return Promise.resolve({ data: [SEMESTER, period] });
      if (url === '/room-requests') {
        const inRequestedPeriod = isActive ? config?.params?.expected_active_semester_id === period.id
          : config?.params?.semester_id === period.id;
        return Promise.resolve({ data: inRequestedPeriod ? [linked] : [] });
      }
      return originalGet(url, config);
    });
    renderPage(notificationLink('room_request_rejected', 'program_head', { room_id: 102, room_request_id: linked.id }, period.id));
    const dialog = await screen.findByRole('dialog', { name: 'Room Request' });
    expect(within(dialog).getByText('Room reserved for exams.')).toBeDefined();
    expect(get).toHaveBeenCalledWith('/room-requests', expect.objectContaining({
      params: isActive ? { expected_active_semester_id: period.id } : { semester_id: period.id },
    }));
    if (!isActive) {
      expect(get.mock.calls.some(([url]) => url.endsWith('/occupancy'))).toBe(false);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
      const history = screen.getByRole('dialog', { name: 'Room Request History' });
      expect(within(history).queryByRole('button', { name: 'Back' })).toBeNull();
    }
  });

  it.each(['secretary', 'director'])('refreshes an open %s request form and blocks a target that gains a head', async role => {
    const user = { id: 10, role, department_id: 1, permissions: ['room.request'], department_program_count: 2, can_edit_program_ids: [7, 8] };
    sessionStorage.setItem('user', JSON.stringify(user));
    const dialog = await openRequestForm();
    const program = await within(dialog).findByRole('combobox', { name: /Program/ });
    await waitFor(() => expect(within(program).getAllByRole('option')).toHaveLength(3));
    fireEvent.change(program, { target: { value: '7' } });
    const picker = await openPicker();
    fireEvent.click(await within(picker).findByRole('button', { name: 'Start Monday 9:00 AM to 10:30 AM' }));
    fireEvent.click(confirmButton(picker));
    fireEvent.change(within(dialog).getByLabelText(/Why do you need this room/), { target: { value: 'Program A lectures' } });
    const send = () => screen.getByRole('button', { name: /Send Request/ }) as HTMLButtonElement;
    await waitFor(() => expect(send().disabled).toBe(false));

    sessionStorage.setItem('user', JSON.stringify({ ...user, can_edit_program_ids: [8] }));
    act(() => publishLiveTopics(['users']));
    await waitFor(() => expect(send().disabled).toBe(true));
    await waitFor(() => expect((program as HTMLSelectElement).value).toBe(''));
    expect(within(program).queryByRole('option', { name: /Program A/ })).toBeNull();
    fireEvent.click(send());
    expect(post).not.toHaveBeenCalled();

    // Deactivation or archival restores the original selection, without choosing a different program.
    sessionStorage.setItem('user', JSON.stringify(user));
    act(() => publishLiveTopics(['users']));
    await waitFor(() => expect(send().disabled).toBe(false));
    expect((program as HTMLSelectElement).value).toBe('7');
  });

  it('blocks office submission when every program has a head', async () => {
    sessionStorage.setItem('user', JSON.stringify({ id: 10, role: 'secretary', department_id: 1, permissions: ['room.request'], department_program_count: 2, can_edit_program_ids: [] }));
    renderPage('/?room=102');
    const button = await screen.findByRole('button', { name: /Request Room/i }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(true));
    expect(button.title).toContain('Every program is managed by its Program Head');
    fireEvent.click(button);
    expect(screen.queryByRole('dialog', { name: 'Request Room' })).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it('blocks office submission if program discovery fails', async () => {
    const previous = get.getMockImplementation()!;
    get.mockImplementation((url, config) => url === '/programs' ? Promise.reject(new Error('offline')) : previous(url, config));
    const dialog = await openRequestForm();
    expect(await within(dialog).findByText(/Program permissions could not be loaded/)).toBeDefined();
    expect((screen.getByRole('button', { name: /Send Request/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(post).not.toHaveBeenCalled();
  });

  it('shows the pending-from-others badge on the Requests button', async () => {
    renderPage();

    const requestsBtn = await screen.findByRole('button', { name: /Requests/i });
    await waitFor(() => expect(requestsBtn.textContent).toContain('1'));
  });

  it('labels the list tabs and supports arrow-key navigation across them', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Requests/i }));

    const dialog = await screen.findByRole('dialog', { name: 'Room Requests' });
    expect(within(dialog).queryByText(/Pending and approved requests/)).toBeNull();
    const tabs = within(within(dialog).getByRole('tablist'));
    expect(tabs.getAllByRole('tab')).toHaveLength(3);
    for (const [name, caption] of [
      [/Requester/, 'Sends a request'],
      [/Requestee/, 'Receives a request'],
      [/Rejected/, 'Declined requests from your department'],
    ] as const) {
      const tab = tabs.getByRole('tab', { name });
      const description = within(dialog).getByText(caption);
      expect(within(tab).queryByText(caption)).toBeNull();
      expect(tabs.queryByText(caption)).toBeNull();
      expect(description.tagName).toBe('P');
      expect(tab.getAttribute('aria-describedby')).toBe(description.id);
    }
    // Requestee opens first because another department is waiting on a decision.
    expect(within(dialog).getByRole('tab', { name: /Requestee/ }).getAttribute('aria-selected')).toBe('true');
    // Only the selected tab's caption is shown.
    expect(within(dialog).getByText('Receives a request').classList.contains('invisible')).toBe(false);
    expect(within(dialog).getByText('Sends a request').classList.contains('invisible')).toBe(true);
    fireEvent.click(tabs.getByRole('tab', { name: /Requester/ }));
    expect(within(dialog).getByText('Sends a request').classList.contains('invisible')).toBe(false);
    expect(within(dialog).getByText('Receives a request').classList.contains('invisible')).toBe(true);
    fireEvent.click(tabs.getByRole('tab', { name: /Requestee/ }));
    expect(within(dialog).getByText('NEE 201')).toBeDefined();
    expect(within(dialog).getByText('1st Sem · AY 2026-2027')).toBeDefined();
    expect(within(dialog).getByText('7:00 AM – 8:30 AM')).toBeDefined();
    expect(within(dialog).queryByText('BUILDING 9-101')).toBeNull();

    const rejectedTab = tabs.getByRole('tab', { name: /Rejected/ });
    const requesterTab = tabs.getByRole('tab', { name: /Requester/ });
    fireEvent.keyDown(tabs.getByRole('tab', { name: /Requestee/ }), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(rejectedTab);
    expect(rejectedTab.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(rejectedTab, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(requesterTab);
    expect(requesterTab.getAttribute('aria-selected')).toBe('true');
    expect(within(dialog).getByText('BUILDING 9-101')).toBeDefined();
    expect(within(dialog).queryByText('NEE 201')).toBeNull();
  });

  it('requests the list for the active semester only (RR-06)', async () => {
    renderPage();
    await screen.findByRole('button', { name: /Requests/i });

    await waitFor(() => expect(get).toHaveBeenCalledWith('/room-requests', { params: { expected_active_semester_id: 7 } }));
  });

  it('shows only rejected outgoing requests in the Rejected tab and updates it live', async () => {
    const [incoming, outgoing] = requestList;
    requestList = [
      { ...incoming, status: 'rejected' },
      outgoing,
      { ...outgoing, id: 3, status: 'approved' },
    ];
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Requests/i }));

    const dialog = await screen.findByRole('dialog', { name: 'Room Requests' });
    expect(await within(dialog).findByText('pending')).toBeDefined();
    const rejectedTab = within(dialog).getByRole('tab', { name: 'Rejected 0' });
    fireEvent.click(rejectedTab);
    expect(within(dialog).getByText('No rejected requests')).toBeDefined();

    const reason = 'Room reserved for exams.';
    requestList = [requestList[0], { ...outgoing, status: 'rejected', review_remarks: reason }, requestList[2]];
    act(() => publishLiveTopics(['rooms']));

    const status = await within(dialog).findByText('rejected');
    expect(within(dialog).getByRole('tab', { name: 'Rejected 1' })).toBe(rejectedTab);
    expect(within(dialog).getByRole('columnheader', { name: /Room Owner/ })).toBeDefined();
    expect(within(dialog).queryByText('approved')).toBeNull();
    expect(within(dialog).queryByText('NEE 201')).toBeNull();
    const row = within(status.closest('tr')!);
    expect(row.getByText('BUILDING 9-101')).toBeDefined();
    expect(row.queryByRole('button', { name: /Cancel request|Give back/i })).toBeNull();
    fireEvent.click(row.getByRole('button', { name: 'View request for BUILDING 9-101' }));
    const preview = await screen.findByRole('dialog', { name: 'Room Request' });
    expect(within(preview).getByText(reason)).toBeDefined();

    fireEvent.click(within(preview).getByRole('button', { name: 'Close' }));
    fireEvent.click(within(dialog).getByRole('tab', { name: /Requester/ }));
    expect(within(dialog).getByText('rejected')).toBeDefined();
    fireEvent.click(within(dialog).getByRole('tab', { name: /Requestee/ }));
    expect(within(dialog).queryByText('rejected')).toBeNull();
  });

  it('keeps previous requests in read-only history when the active semester changes', async () => {
    const base = get.getMockImplementation()!;
    get.mockImplementation((url, config) => {
      if (url === '/room-requests/periods') return Promise.resolve({ data: [{ ...SEMESTER, is_active: false }] });
      if (url === '/room-requests' && config?.params?.expected_active_semester_id === 8) return Promise.resolve({ data: [] });
      return base(url, config);
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Requests/i }));
    const requestsDialog = await screen.findByRole('dialog', { name: 'Room Requests' });
    fireEvent.click(await within(requestsDialog).findByRole('button', { name: 'View request for NEE 201' }));
    expect(await screen.findByRole('button', { name: 'Reject' })).toBeTruthy();

    activeSemester = { ...SEMESTER, id: 8, semester: '2nd' };
    act(() => publishLiveTopics(['settings']));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull());
    expect(await within(requestsDialog).findByText('No active requests')).toBeTruthy();
    expect(within(requestsDialog).queryByText('NEE 201')).toBeNull();

    fireEvent.click(within(requestsDialog).getByRole('button', { name: 'View history' }));
    const history = await screen.findByRole('dialog', { name: 'Room Request History' });
    fireEvent.change(await within(history).findByRole('combobox', { name: 'Academic period' }), { target: { value: '7' } });
    fireEvent.click(await within(history).findByRole('button', { name: 'View request for NEE 201' }));
    const historicalRequest = await screen.findByRole('dialog', { name: 'Room Request' });
    expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull();
    fireEvent.click(within(historicalRequest).getByRole('button', { name: 'Close' }));
    fireEvent.click(within(history).getByRole('button', { name: 'Back' }));
    expect(screen.queryByRole('dialog', { name: 'Room Request History' })).toBeNull();
    const activeRequests = await screen.findByRole('dialog', { name: 'Room Requests' });
    expect(within(activeRequests).getByText('No active requests')).toBeTruthy();
  });

  it('filters rejected outgoing requests by academic period in history', async () => {
    const previousPeriod = { ...SEMESTER, id: 6, semester: '2nd', academic_year: '2025-2026', is_active: false };
    const earlierPeriod = { ...previousPeriod, id: 5, semester: '1st' };
    const [incoming, outgoing] = requestList;
    const reason = 'Room reserved for exams.';
    const previousRequests: RoomRequest[] = [
      { ...incoming, academic_semester: previousPeriod, status: 'rejected' },
      { ...outgoing, academic_semester: previousPeriod, status: 'rejected', review_remarks: reason },
      { ...outgoing, id: 3, academic_semester: previousPeriod, status: 'approved' },
    ];
    const base = get.getMockImplementation()!;
    get.mockImplementation((url, config) => {
      if (url === '/room-requests/periods') return Promise.resolve({ data: [previousPeriod, earlierPeriod] });
      if (url === '/room-requests' && config?.params?.semester_id === previousPeriod.id) {
        return Promise.resolve({ data: previousRequests });
      }
      if (url === '/room-requests' && config?.params?.semester_id === earlierPeriod.id) {
        return Promise.resolve({ data: [{ ...outgoing, academic_semester: earlierPeriod, status: 'approved' }] });
      }
      return base(url, config);
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Requests/i }));
    const requestsDialog = await screen.findByRole('dialog', { name: 'Room Requests' });
    fireEvent.click(within(requestsDialog).getByRole('button', { name: 'View history' }));

    const history = within(await screen.findByRole('dialog', { name: 'Room Request History' }));
    const periodSelect = await history.findByRole('combobox', { name: 'Academic period' });
    fireEvent.change(periodSelect, { target: { value: String(previousPeriod.id) } });
    fireEvent.click(await history.findByRole('tab', { name: 'Rejected 1' }));
    expect(history.getByText('rejected')).toBeDefined();
    expect(history.queryByText('approved')).toBeNull();
    expect(history.queryByText('NEE 201')).toBeNull();
    fireEvent.click(history.getByRole('button', { name: 'View request for BUILDING 9-101' }));
    const preview = within(await screen.findByRole('dialog', { name: 'Room Request' }));
    expect(preview.getByText(reason)).toBeDefined();
    fireEvent.click(preview.getByRole('button', { name: 'Close' }));

    fireEvent.change(periodSelect, { target: { value: String(earlierPeriod.id) } });
    expect(await history.findByText('No rejected requests')).toBeDefined();
    expect(history.getByRole('tab', { name: 'Rejected 0' }).getAttribute('aria-selected')).toBe('true');
    expect(history.queryByText('BUILDING 9-101')).toBeNull();
  });

  it('shows an empty worklist when there is no active semester', async () => {
    const base = get.getMockImplementation()!;
    get.mockImplementation((url, config) => url === '/semesters/active'
      ? Promise.reject({ response: { status: 404 } }) : base(url, config));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Requests/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Room Requests' });
    expect(await within(dialog).findByText('No active requests')).toBeTruthy();
    expect(get.mock.calls.some(([url]) => url === '/room-requests')).toBe(false);
  });

  it('hides the old worklist when activation occurs between the semester and request reads', async () => {
    const base = get.getMockImplementation()!;
    let switched = false;
    get.mockImplementation((url, config) => {
      if (url === '/room-requests' && switched) {
        return config?.params?.expected_active_semester_id === 7
          ? Promise.reject({ response: { status: 409, data: { message: 'The active semester changed.' } } })
          : Promise.resolve({ data: [] });
      }
      return base(url, config);
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Requests/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Room Requests' });
    expect(await within(dialog).findByText('NEE 201')).toBeTruthy();

    switched = true;
    act(() => publishLiveTopics(['settings']));
    expect(await within(dialog).findByText('The active semester changed.')).toBeTruthy();
    expect(within(dialog).queryByText('NEE 201')).toBeNull();

    activeSemester = { ...SEMESTER, id: 8, semester: '2nd' };
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));
    expect(await within(dialog).findByText('No active requests')).toBeTruthy();
  });

  it('keeps a failed request list distinct from an empty one, with retry', async () => {
    let fail = true;
    const base = get.getMockImplementation()!;
    get.mockImplementation((url: string, config?: unknown) => (
      url === '/room-requests' && fail ? Promise.reject(new Error('offline')) : base(url, config)
    ));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Requests/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Room Requests' });

    expect(await within(dialog).findByText('Room requests could not be loaded.')).toBeDefined();
    expect(within(dialog).queryByText('No active requests')).toBeNull();

    fail = false;
    fireEvent.click(within(dialog).getByRole('button', { name: /Retry/ }));
    expect(await within(dialog).findByText('NEE 201')).toBeDefined();
  });

  it('shows the selected room read-only with its owner and semester', async () => {
    const dialog = await openRequestForm();

    const selectedRoom = within(dialog).getByText('Selected room').parentElement!;
    expect(within(selectedRoom).queryByRole('combobox')).toBeNull();
    expect(within(selectedRoom).getByText('BUILDING 9-101')).toBeDefined();
    expect(within(selectedRoom).getByText('Building 9')).toBeDefined();
    expect(within(dialog).getByText('College of Criminal Justice')).toBeDefined();
    expect(within(dialog).getAllByText(/1st Semester, AY 2026-2027/).length).toBeGreaterThan(0);
    expect((screen.getByRole('button', { name: /Send Request/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('blocks choosing and submitting when availability fails, then allows it after retry (RR-04)', async () => {
    let fail = true;
    const dialog = await openRequestForm(() => {
      occupancy = () => (fail ? Promise.reject(new Error('timeout')) : Promise.resolve({ data: occupancyOf() }));
    });
    fireEvent.change(within(dialog).getByLabelText(/Why do you need this room/), { target: { value: 'IT 1A lectures' } });

    const picker = await openPicker();
    expect(await within(picker).findByText(/timetable could not be loaded/)).toBeDefined();
    expect(within(picker).queryByRole('button', { name: /^Start / })).toBeNull();
    expect(confirmButton(picker).disabled).toBe(true);

    fail = false;
    fireEvent.click(within(picker).getByRole('button', { name: /Retry/ }));
    fireEvent.click(await within(picker).findByRole('button', { name: 'Start Monday 9:00 AM to 10:30 AM' }));
    fireEvent.click(confirmButton(picker));

    expect(await within(dialog).findByText('Every Monday')).toBeDefined();
    expect((screen.getByRole('button', { name: /Send Request/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('submits a confirmed 3-hour weekly window for the active semester and keeps entries after a failure (RR-05)', async () => {
    post.mockRejectedValueOnce({ isAxiosError: true, response: { status: 422, data: { message: 'BUILDING 9-101 is not vacant.' } } });
    const dialog = await openRequestForm();
    const picker = await openPicker();

    fireEvent.click(within(picker).getByRole('radio', { name: '3 hours' }));
    fireEvent.click(await within(picker).findByRole('button', { name: 'Start Wednesday 10:00 AM to 1:00 PM' }));
    expect(within(picker).getByText(/Selected:/).textContent).toContain('Wednesday, 10:00 AM – 1:00 PM');
    fireEvent.click(confirmButton(picker));

    expect(await within(dialog).findByText('Every Wednesday')).toBeDefined();
    expect(within(dialog).getAllByText(/10:00 AM – 1:00 PM/).length).toBeGreaterThan(0);
    expect(within(dialog).getAllByText('3 hours').length).toBeGreaterThan(0);
    fireEvent.change(within(dialog).getByLabelText(/Why do you need this room/), { target: { value: 'IT 2B lectures' } });

    fireEvent.click(screen.getByRole('button', { name: /Send Request/ }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith('/room-requests', {
      room_id: 102,
      semester_id: 7,
      expected_active_semester_id: 7,
      purpose: 'IT 2B lectures',
      windows: [{ day: 'Wednesday', start_time: '10:00', end_time: '13:00' }],
    });
    expect(await within(dialog).findByText(/Your entries are kept/)).toBeDefined();
    expect(within(dialog).getByText('Every Wednesday')).toBeDefined();
    expect((within(dialog).getByLabelText(/Why do you need this room/) as HTMLTextAreaElement).value).toBe('IT 2B lectures');
  });

  it('reopens the picker with the confirmed selection preserved', async () => {
    const dialog = await openRequestForm();
    let picker = await openPicker();
    fireEvent.click(within(picker).getByRole('radio', { name: '3 hours' }));
    fireEvent.click(await within(picker).findByRole('button', { name: 'Start Friday 1:00 PM to 4:00 PM' }));
    fireEvent.click(confirmButton(picker));

    fireEvent.click(await within(dialog).findByRole('button', { name: /Change Schedule/ }));
    picker = await screen.findByRole('dialog', { name: 'Choose Schedule' });
    expect((within(picker).getByRole('radio', { name: '3 hours' }) as HTMLInputElement).checked).toBe(true);
    expect(within(picker).getByRole('button', { name: 'Start Friday 1:00 PM to 4:00 PM' }).getAttribute('aria-pressed')).toBe('true');
    expect(confirmButton(picker).disabled).toBe(false);

    fireEvent.click(within(picker).getByRole('button', { name: 'Cancel' }));
    expect(within(dialog).getByText('Every Friday')).toBeDefined();
  });

  it('refuses starts that overlap a booking by exact minutes or run past closing (RR-09)', async () => {
    occupancy = () => Promise.resolve({
      data: occupancyOf([{ kind: 'grant', day: 'Monday', start_time: '07:00', end_time: '08:40', department_code: 'CIT', label: 'Lent to CIT' }]),
    });
    await openRequestForm();
    const picker = await openPicker();

    // 8:30 would overlap the booking that ends at 8:40; rounding it to 8:30 would wrongly allow it.
    const overlapping = await within(picker).findByRole('button', { name: 'Monday 8:30 AM to 10:00 AM, unavailable' });
    expect((overlapping as HTMLButtonElement).disabled).toBe(true);
    expect((within(picker).getByRole('button', { name: 'Start Monday 9:00 AM to 10:30 AM' }) as HTMLButtonElement).disabled).toBe(false);

    // Operating hours end at 7:00 PM: 5:30 PM fits 1.5 hours, but 5:00 PM does not fit 3 hours.
    expect((within(picker).getByRole('button', { name: 'Start Tuesday 5:30 PM to 7:00 PM' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(within(picker).getByRole('radio', { name: '3 hours' }));
    expect((within(picker).getByRole('button', { name: 'Tuesday 5:00 PM to 8:00 PM, unavailable' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(picker).getByRole('button', { name: 'Start Tuesday 4:00 PM to 7:00 PM' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('says when no window of the chosen length is free', async () => {
    occupancy = () => Promise.resolve({
      data: occupancyOf(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].flatMap((day) => [
        { kind: 'class' as const, day, start_time: '07:00', end_time: '12:00', department_code: 'CCJPS', label: 'CRIM 101' },
        { kind: 'class' as const, day, start_time: '14:00', end_time: '19:00', department_code: 'CCJPS', label: 'CRIM 102' },
      ])),
    });
    await openRequestForm();
    const picker = await openPicker();

    expect(await within(picker).findByRole('button', { name: 'Start Monday 12:00 PM to 1:30 PM' })).toBeDefined();
    fireEvent.click(within(picker).getByRole('radio', { name: '3 hours' }));
    expect(await within(picker).findByText(/No free 3 hours window/)).toBeDefined();
    expect(within(picker).queryByRole('button', { name: /^Start / })).toBeNull();
  });

  it('ignores a late availability response from the previous semester (RR-06)', async () => {
    let releaseOld: (value: { data: Occupancy }) => void = () => undefined;
    const dialog = await openRequestForm(() => {
      occupancy = (_roomId, params) => (params?.semester_id === 7
        ? new Promise((resolve) => { releaseOld = resolve; })
        : Promise.resolve({ data: occupancyOf() }));
    });

    activeSemester = { ...SEMESTER, id: 8, semester: '2nd' };
    act(() => publishLiveTopics(['settings']));
    expect(await within(dialog).findByText(/active semester changed while this form was open/)).toBeDefined();

    const picker = await openPicker();
    expect(await within(picker).findByRole('button', { name: 'Start Monday 7:00 AM to 8:30 AM' })).toBeDefined();
    releaseOld({ data: occupancyOf([{ kind: 'class', day: 'Monday', start_time: '07:00', end_time: '19:00', department_code: 'CCJPS', label: 'CRIM 101' }]) });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((within(picker).getByRole('button', { name: 'Start Monday 7:00 AM to 8:30 AM' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('locks new requests while changing semesters and until the owner timetable is approved', async () => {
    const message = "Borrowing opens after final VPAA approval of the owning department's timetable for this semester.";
    let ownerApproved = false;
    occupancy = async (_roomId, params) => ({
      data: {
        ...occupancyOf(),
        borrowing: params?.semester_id === 7 || ownerApproved
          ? { open: true, message: null }
          : { open: false, message },
      },
    });
    renderPage('/?room=102');
    const requestButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Request Room' });
    await waitFor(() => expect(requestButton().disabled).toBe(false));

    activeSemester = { ...SEMESTER, id: 8, semester: '2nd' };
    act(() => window.dispatchEvent(new CustomEvent(LIVE_UPDATE_EVENT, { detail: { topics: ['settings'] } })));
    expect(requestButton().disabled).toBe(true);
    await waitFor(() => expect(requestButton().title).toBe(message));
    expect(post).not.toHaveBeenCalled();

    ownerApproved = true;
    act(() => publishLiveTopics(['approvals']));
    await waitFor(() => expect(requestButton().disabled).toBe(false));
  });

  it('keeps Reject available when the room cannot be lent', async () => {
    const message = "Borrowing opens after final VPAA approval of the owning department's timetable for this semester.";
    occupancy = async () => ({ data: { ...occupancyOf(), borrowing: { open: false, message } } });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Requests/i }));
    fireEvent.click(await screen.findByRole('button', { name: /View request for NEE 201/ }));

    expect(await screen.findByText(message)).toBeDefined();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Approve' }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Reject' }).disabled).toBe(false);
  });

  it('updates the page cache and invalidates grant-dependent caches after a local change (RR-07)', async () => {
    post.mockResolvedValue({ data: { message: 'Room request approved.', data: { ...requestList[0], status: 'approved' } } });
    setCachedData('scheduler:initial-data:7', { rooms: [] });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Requests/i }));
    fireEvent.click(await screen.findByRole('button', { name: /View request for NEE 201/ }));
    const approve = await screen.findByRole<HTMLButtonElement>('button', { name: /Approve/ });
    await waitFor(() => expect(approve.disabled).toBe(false));
    fireEvent.click(approve);

    await waitFor(() => expect(post).toHaveBeenCalledWith('/room-requests/1/approve', { remarks: undefined }));
    await waitFor(() => {
      const cached = getCachedData<{ requests: RoomRequest[] }>(CACHE_KEY);
      expect(cached?.requests.find((item) => item.id === 1)?.status).toBe('approved');
    });
    // Scheduler data that embeds grant windows is invalidated without relying on a WebSocket echo.
    expect(isCacheFresh('scheduler:initial-data:7')).toBe(false);
  });

  it('requires a reason before rejecting', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Requests/i }));
    fireEvent.click(await screen.findByRole('button', { name: /View request for NEE 201/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Reject/ }));

    expect(await screen.findByText('Enter a reason to reject this request.')).toBeDefined();
    expect(post).not.toHaveBeenCalled();
  });

  it('explains temporary Online classes before revoking and refreshes the grant-dependent caches', async () => {
    requestList = [request({ id: 1, status: 'approved', windows: [{ day: 'Monday', start_time: '11:00', end_time: '13:00' }] })];
    occupancy = () => Promise.resolve({
      data: occupancyOf([], [
        { id: 55, semester_id: 7, section_id: 1, course_id: 1, faculty_id: null, room_id: 101, department_id: 2, day: 'Monday', start_time: '11:00:00', end_time: '12:30:00', mode: 'on-site', status: 'finalized', course: { id: 1, course_code: 'CRIM 101', course_name: 'Crim' }, section: { id: 1, section_name: 'CRIM 1A' } },
        { id: 56, semester_id: 7, section_id: 2, course_id: 2, faculty_id: null, room_id: 101, department_id: 1, day: 'Monday', start_time: '11:00:00', end_time: '12:30:00', mode: 'on-site', status: 'finalized', course: { id: 2, course_code: 'CAS 100', course_name: 'Owner class' }, section: { id: 2, section_name: 'CAS 1A' } },
      ]),
    });
    const message = 'Room grant revoked. 1 class meeting moved temporarily online until a replacement room is assigned.';
    post.mockImplementation(async () => {
      requestList = [{ ...requestList[0], status: 'revoked', review_remarks: 'Room needed by CAS' }];
      return { data: { message, data: requestList[0], released_schedule_count: 1, released_schedule_ids: [55] } };
    });
    setCachedData('scheduler:initial-data:7', { rooms: [] });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Requests/i }));
    fireEvent.click(await screen.findByRole('tab', { name: /Requestee/ }));
    fireEvent.click(await screen.findByRole('button', { name: /View request for NEE 201/ }));

    expect(await screen.findByText(/1 class meeting will temporarily move to/)).toBeDefined();
    expect(screen.getByText('Online')).toBeDefined();
    expect(screen.getByText(/until a replacement room is assigned/)).toBeDefined();
    expect(screen.getByText(/CRIM 101 CRIM 1A/)).toBeDefined();
    expect(screen.queryByText(/CAS 100/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Revoke Grant/ }));
    expect(await screen.findByText('Enter a reason to revoke this grant.')).toBeDefined();
    expect(confirm).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('textbox', { name: /Reason for revoking/ }), { target: { value: 'Room needed by CAS' } });
    fireEvent.click(screen.getByRole('button', { name: /Revoke Grant/ }));

    await waitFor(() => expect(post).toHaveBeenCalledWith('/room-requests/1/revoke', { remarks: 'Room needed by CAS' }));
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Revoke Room Grant',
      message: expect.stringContaining('temporarily move to Online until a replacement room is assigned: CRIM 101 CRIM 1A'),
    }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Room Request', message));
    expect(getCachedData<{ requests: RoomRequest[] }>(CACHE_KEY)?.requests[0]?.status).toBe('revoked');
    expect(isCacheFresh('scheduler:initial-data:7')).toBe(false);
  });

  it('keeps the borrowing department\'s Give Back preview and confirmation on Room TBA', async () => {
    requestList = [{ ...requestList[1], status: 'approved' }];
    occupancy = () => Promise.resolve({
      data: occupancyOf([], [
        { id: 57, semester_id: 7, room_id: 102, department_id: 1, day: 'Tuesday', start_time: '13:00:00', end_time: '14:30:00', mode: 'on-site', status: 'finalized' },
      ]),
    });
    confirm.mockResolvedValue(false);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Requests/i }));
    fireEvent.click(await screen.findByRole('button', { name: /View request for BUILDING 9-101/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Room Request' });

    expect(await within(dialog).findByText(/1 class meeting will move to/)).toBeDefined();
    expect(within(dialog).getByText('Room TBA')).toBeDefined();
    expect(within(dialog).queryByText('Online')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: /Give Back Room/ }));

    await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Give Back Room',
      message: expect.stringContaining('will move to Room TBA and need a new room'),
    })));
    expect(post).not.toHaveBeenCalled();
  });

  it('does not offer approval when the room was reassigned after the request (RR-01)', async () => {
    requestList = [request({ id: 1, owner_changed: true, room: { id: 101, room_code: 'NEE 201', building: 'NEE', room_type: 'lecture', department_id: 3 } })];
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Requests/i }));
    fireEvent.click(await screen.findByRole('button', { name: /View request for NEE 201/ }));

    expect(await screen.findByText(/was reassigned after this request was sent/)).toBeDefined();
    expect(screen.queryByRole('button', { name: /^Approve$/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Reject/ })).toBeDefined();
  });
});
