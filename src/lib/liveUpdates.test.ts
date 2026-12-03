import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCachedData, hasCachedData, isCacheFresh, setCachedData } from './dataCache';
import { LIVE_UPDATE_EVENT, publishLiveTopics, scheduleResync, startLiveUpdates, stopLiveUpdates, type LiveUpdateDetail } from './liveUpdates';
import { getLiveSocketId } from './liveSocket';
import api from './api';
import { useLiveRefresh, useLiveRevision } from '../hooks/useLiveRefresh';

const setVisibility = (state: DocumentVisibilityState) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
};

describe('live updates', () => {
  const received: string[][] = [];
  const listener = (event: Event) => received.push((event as CustomEvent<LiveUpdateDetail>).detail.topics);

  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    received.length = 0;
    setVisibility('visible');
    window.addEventListener(LIVE_UPDATE_EVENT, listener);
  });

  afterEach(() => {
    window.removeEventListener(LIVE_UPDATE_EVENT, listener);
    stopLiveUpdates();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('invalidates only the affected cache groups, dashboards included', () => {
    setCachedData('page:dean-schedules:3', { rows: 1 });
    setCachedData('dashboard:dean:7', { rows: 1 });
    setCachedData('page:users', { rows: 1 });

    publishLiveTopics(['approvals']);

    expect(isCacheFresh('page:dean-schedules:3')).toBe(false);
    expect(isCacheFresh('dashboard:dean:7')).toBe(false);
    expect(isCacheFresh('page:users')).toBe(true);
    // Invalidated copies stay renderable, so a revisit paints without a skeleton.
    expect(hasCachedData('page:dean-schedules:3')).toBe(true);
    expect(getCachedData('dashboard:dean:7')).toEqual({ rows: 1 });
  });

  it('coalesces a burst of signals into one page refresh', () => {
    publishLiveTopics(['schedules']);
    publishLiveTopics(['schedules', 'rooms']);
    publishLiveTopics(['faculty']);

    expect(received).toHaveLength(0);
    vi.advanceTimersByTime(300);

    expect(received).toHaveLength(1);
    expect([...received[0]].sort()).toEqual(['faculty', 'rooms', 'schedules']);
  });

  it('invalidates instructor data in the scheduler and assignments without evicting unrelated schedules', () => {
    setCachedData('scheduler:faculty-edit', { faculties: [] });
    setCachedData('page:instructor-assignments:faculty-edit', { faculties: [] });
    setCachedData('page:dean-schedules:faculty-edit', { rows: 1 });

    publishLiveTopics(['faculty']);

    expect(isCacheFresh('scheduler:faculty-edit')).toBe(false);
    expect(isCacheFresh('page:instructor-assignments:faculty-edit')).toBe(false);
    expect(isCacheFresh('page:dean-schedules:faculty-edit')).toBe(true);
  });

  it('holds refreshes in a hidden tab until it is shown again', () => {
    setVisibility('hidden');
    publishLiveTopics(['approvals']);
    vi.advanceTimersByTime(1000);
    expect(received).toHaveLength(0);

    setVisibility('visible');
    publishLiveTopics([]);
    vi.advanceTimersByTime(300);
    // Still pending: only a visibilitychange (wired once signed in) or a new
    // signal flushes, and a new signal carries the held topics with it.
    publishLiveTopics(['rooms']);
    vi.advanceTimersByTime(300);
    expect(received).toHaveLength(1);
    expect([...received[0]].sort()).toEqual(['approvals', 'rooms']);
  });

  it('shares local workflow changes across signed-in tabs without a websocket', async () => {
    const channel = { onmessage: null as ((event: { data: unknown }) => void) | null, postMessage: vi.fn(), close: vi.fn() };
    const Broadcast = vi.fn(function () { return channel; });
    vi.stubGlobal('BroadcastChannel', Broadcast);
    const get = vi.spyOn(api, 'get').mockResolvedValueOnce({ data: { enabled: false } });
    await startLiveUpdates(9);
    get.mockRestore();
    expect(Broadcast).toHaveBeenCalledWith('wicars:live:9');

    publishLiveTopics(['settings', 'notifications']);
    expect(channel.postMessage).toHaveBeenCalledExactlyOnceWith(['settings']);
    vi.advanceTimersByTime(300);
    setVisibility('hidden');
    channel.onmessage?.({ data: ['approvals', 'rooms', 'notifications', 'unknown'] });
    vi.advanceTimersByTime(300);
    expect(received).toHaveLength(1);
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(received[1]).toEqual(['approvals', 'rooms']);
    expect(channel.postMessage).toHaveBeenCalledTimes(1);
    stopLiveUpdates();
    expect(channel.close).toHaveBeenCalledOnce();
  });

  it('runs a page refresh only for the topics that page shows', () => {
    const onSchedules = vi.fn();
    renderHook(() => useLiveRefresh(['schedules'], onSchedules));
    const { result } = renderHook(() => useLiveRevision(['users']));

    act(() => {
      publishLiveTopics(['schedules']);
      vi.advanceTimersByTime(300);
    });

    expect(onSchedules).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(0);

    act(() => {
      publishLiveTopics(['users']);
      vi.advanceTimersByTime(300);
    });

    expect(onSchedules).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(1);
  });

  it('invalidates cached data at once after a reconnect but waits to refetch', () => {
    setCachedData('page:rooms:1', { rows: 1 });

    scheduleResync(() => 0.5);

    expect(isCacheFresh('page:rooms:1')).toBe(false);
    // 1000ms + half the 2000ms jitter, then the usual 300ms debounce.
    vi.advanceTimersByTime(2000);
    expect(received).toHaveLength(0);
    vi.advanceTimersByTime(300);
    expect(received).toHaveLength(1);
  });

  it('collapses repeated reconnects into one catch-up refetch', () => {
    scheduleResync(() => 0);
    vi.advanceTimersByTime(500);
    scheduleResync(() => 0);
    vi.advanceTimersByTime(500);
    scheduleResync(() => 0);
    vi.advanceTimersByTime(1300);

    expect(received).toHaveLength(1);
  });

  it('sends no socket id while disconnected', async () => {
    let headers: Record<string, unknown> = {};
    api.defaults.adapter = (config) => {
      headers = { ...config.headers };
      return Promise.resolve({ data: {}, status: 200, statusText: 'OK', headers: {}, config });
    };

    expect(getLiveSocketId()).toBeNull();
    await api.get('/me');
    expect(headers['X-Socket-ID']).toBeUndefined();
  });
});
