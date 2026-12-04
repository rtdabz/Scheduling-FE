import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../lib/api';
import { LIVE_UPDATE_EVENT } from '../lib/liveUpdates';
import { useSystemNotifications } from './useSystemNotifications';

vi.mock('../lib/api', () => ({ default: { get: vi.fn(), patch: vi.fn() } }));
vi.mock('../lib/liveSocket', () => ({ isLiveConnected: () => false }));
vi.mock('../lib/currentUser', () => ({ fetchCurrentUser: vi.fn(() => Promise.resolve()) }));

const user = (id: number, role: string, programId = 1) => {
  localStorage.setItem('user', JSON.stringify({ id, role, department_id: 1, program_id: programId }));
};
const response = (id: number, unread = 1, type = 'schedule_submitted') => ({
  data: { data: [{ id, type, title: 'Schedule update', message: 'Updated', created_at: '2026-11-13T08:00:00Z', read_at: null }], unread_count: unread },
});
const changed = (topic: string) => window.dispatchEvent(new CustomEvent(LIVE_UPDATE_EVENT, { detail: { topics: [topic] } }));
const start = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  user(1, 'dean');
  vi.mocked(api.get).mockResolvedValue(response(10, 7));
  vi.mocked(api.patch).mockResolvedValue({ data: {} });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useSystemNotifications', () => {
  it('displays Schedule Addition wording for an existing notification', async () => {
    const notice = response(10, 1, 'schedule_amendment_submitted');
    vi.mocked(api.get).mockResolvedValueOnce({ data: { ...notice.data, data: [{
      ...notice.data.data[0], title: 'Schedule amendment submitted to Dean',
      message: 'IT-1A has an amendment for IT 102.', metadata: { schedule_amendment_id: 7 },
    }] } });
    const { result } = renderHook(() => useSystemNotifications());
    await start();
    expect(result.current.feedItems[0]).toMatchObject({
      title: 'Schedule Addition submitted to Dean',
      action: expect.stringContaining('IT-1A has a Course Addition for IT 102.'),
      href: '/dean/schedules/approval?course_addition=7',
    });
  });

  it('loads older unread notifications and refreshes consecutive pages after a new arrival', async () => {
    const firstPage = (id: number, unread: number, next: string) => ({
      data: { ...response(id, unread).data, next_cursor: next },
    });
    const { result, rerender } = renderHook(({ unreadOnly }) => useSystemNotifications(8, 15000, unreadOnly),
      { initialProps: { unreadOnly: false } });
    const recent = response(10, 2);
    vi.mocked(api.get).mockResolvedValueOnce({ data: { ...recent.data, data: [{ ...recent.data.data[0], read_at: '2026-11-13T09:00:00Z' }] } });
    await start();
    expect(result.current.feedItems[0].isUnread).toBe(false);

    vi.mocked(api.get).mockResolvedValueOnce(firstPage(8, 2, 'after-eight'));
    rerender({ unreadOnly: true });
    expect(result.current.unreadCount).toBe(2);
    await start();
    expect(api.get).toHaveBeenLastCalledWith('/notifications', { params: { limit: 8, unread_only: 1 } });
    expect(result.current.feedItems.map(item => item.id)).toEqual([8]);
    expect(result.current.hasMore).toBe(true);

    vi.mocked(api.get).mockResolvedValueOnce(firstPage(8, 2, 'after-eight')).mockResolvedValueOnce(response(7, 2));
    await act(async () => { await result.current.loadMore(); });
    expect(api.get).toHaveBeenLastCalledWith('/notifications', { params: { limit: 8, unread_only: 1, cursor: 'after-eight' } });
    expect(result.current.feedItems.map(item => item.id)).toEqual([8, 7]);
    expect(result.current.hasMore).toBe(false);

    vi.mocked(api.get).mockResolvedValueOnce(firstPage(11, 3, 'after-eleven')).mockResolvedValueOnce(firstPage(8, 3, 'after-eight'));
    await act(async () => { changed('notifications'); });
    expect(api.get).toHaveBeenLastCalledWith('/notifications', { params: { limit: 8, unread_only: 1, cursor: 'after-eleven' } });
    expect(result.current.feedItems.map(item => item.id)).toEqual([11, 8]);
    expect(result.current.unreadCount).toBe(3);
    expect(result.current.hasMore).toBe(true);
  });

  it('uses the notification record’s academic period for a Program Head room request', async () => {
    user(1, 'program_head');
    const notice = response(10, 1, 'room_request_rejected');
    vi.mocked(api.get).mockResolvedValueOnce({ data: { ...notice.data, data: [{
      ...notice.data.data[0], semester_id: 4, metadata: { room_request_id: 7, room_id: 22 },
    }] } });
    const { result } = renderHook(() => useSystemNotifications());
    await start();
    expect(result.current.feedItems[0].href).toBe('/program_head/room-requests?room=22&request=7&semester=4');
  });

  it('uses the authorized backend list and count together without deriving the badge from the page size', async () => {
    const { result } = renderHook(() => useSystemNotifications(1));
    await start();
    expect(api.get).toHaveBeenCalledWith('/notifications', { params: { limit: 1 } });
    expect(result.current.feedItems.map(item => item.id)).toEqual([10]);
    expect(result.current.unreadCount).toBe(7);
    expect(result.current.feedItems[0].href).toBe('/dean/schedules/approval');
    expect(result.current.isLoading).toBe(false);
  });

  it('refreshes both list and badge on the private notification signal, without reacting to global approvals', async () => {
    const { result } = renderHook(() => useSystemNotifications());
    await start();
    act(() => { changed('approvals'); });
    expect(api.get).toHaveBeenCalledTimes(1);
    vi.mocked(api.get).mockResolvedValueOnce(response(20, 2));
    await act(async () => { changed('notifications'); });
    expect(result.current.feedItems.map(item => item.id)).toEqual([20]);
    expect(result.current.unreadCount).toBe(2);
  });

  it('prevents an older poll response from restoring unread data after a newer refresh', async () => {
    let finishOld!: (value: ReturnType<typeof response>) => void;
    vi.mocked(api.get).mockReturnValueOnce(new Promise(resolve => { finishOld = resolve; }));
    const { result } = renderHook(() => useSystemNotifications());
    await start();
    vi.mocked(api.get).mockResolvedValueOnce(response(20, 0));
    await act(async () => { changed('notifications'); });
    expect(result.current.unreadCount).toBe(0);
    await act(async () => { finishOld(response(10, 8)); });
    expect(result.current.feedItems.map(item => item.id)).toEqual([20]);
    expect(result.current.unreadCount).toBe(0);
  });

  it('clears the visible feed immediately when identity or role changes and discards the old account response', async () => {
    const { result, rerender } = renderHook(() => useSystemNotifications());
    await start();
    expect(result.current.feedItems).toHaveLength(1);
    let finishOld!: (value: ReturnType<typeof response>) => void;
    vi.mocked(api.get).mockReturnValueOnce(new Promise(resolve => { finishOld = resolve; }));
    act(() => { changed('notifications'); });
    user(2, 'vpaa');
    rerender();
    expect(result.current.feedItems).toEqual([]);
    expect(result.current.unreadCount).toBe(0);
    vi.mocked(api.get).mockResolvedValueOnce(response(30, 3, 'schedule_approved_by_dean'));
    await start();
    await act(async () => { finishOld(response(11, 99)); });
    expect(result.current.feedItems.map(item => item.id)).toEqual([30]);
    expect(result.current.feedItems[0].href).toBe('/schedules/approval');
    expect(result.current.unreadCount).toBe(3);
  });

  it('clears old program data on a storage change and leaves no stale badge when the next fetch fails', async () => {
    user(1, 'program_head', 1);
    const { result } = renderHook(() => useSystemNotifications());
    await start();
    user(1, 'program_head', 2);
    vi.mocked(api.get).mockRejectedValueOnce(new Error('Unavailable'));
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'user' })); });
    expect(result.current.feedItems).toEqual([]);
    expect(result.current.unreadCount).toBe(0);
    await start();
    expect(result.current.feedItems).toEqual([]);
    expect(result.current.unreadCount).toBe(0);
    expect(result.current.isLoading).toBe(false);
  });

  it('refreshes after reads and prevents an old account callback from marking the new account feed read', async () => {
    const { result } = renderHook(() => useSystemNotifications());
    await start();
    vi.mocked(api.get).mockResolvedValueOnce(response(10, 0));
    await act(async () => { await result.current.markAsRead(10); });
    expect(api.patch).toHaveBeenCalledWith('/notifications/10/read');
    expect(result.current.unreadCount).toBe(0);
    const staleMarkAll = result.current.markAllAsRead;
    user(2, 'vpaa');
    await act(async () => { await staleMarkAll(); });
    expect(api.patch).toHaveBeenCalledTimes(1);
  });
});
