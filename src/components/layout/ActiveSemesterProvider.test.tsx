import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider, useToast } from '../../context/ToastContext';
import { useActiveSemester } from '../../hooks/useActiveSemester';
import { usePeriodConfirmation } from '../../hooks/usePeriodConfirmation';
import api from '../../lib/api';
import { clearDataCache, getCachedData, setCachedData } from '../../lib/dataCache';
import { LIVE_UPDATE_EVENT, scheduleResync, stopLiveUpdates } from '../../lib/liveUpdates';
import ActiveSemesterProvider from './ActiveSemesterProvider';
import ActiveSemesterWorkspace from './ActiveSemesterWorkspace';

vi.mock('../../lib/api', () => ({ default: { get: vi.fn() } }));

const first = { id: 1, academic_year: '2025-2026', semester: '2nd' };
const second = { id: 2, academic_year: '2026-2027', semester: '1st' };

function PeriodLabel() {
  const { semester } = useActiveSemester();
  return <span>{semester?.academic_year ?? 'No period'}</span>;
}

function Selection({ label }: { label: string }) {
  const [selected, setSelected] = useState(false);
  return <button onClick={() => setSelected(true)}>{label} {selected ? 'selected' : 'empty'}</button>;
}

function Confirmation({ onSettled }: { onSettled: (answer: boolean) => void }) {
  const confirm = usePeriodConfirmation();
  const { confirmRequest } = useToast();
  return <>
    <button onClick={() => { void confirm({ title: 'Confirm first-term change', message: '' }).then(onSettled); }}>Ask</button>
    {confirmRequest?.title}
  </>;
}

describe('shared active semester', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(api.get).mockReset();
    sessionStorage.clear();
    clearDataCache();
  });

  afterEach(() => {
    cleanup();
    stopLiveUpdates();
    vi.useRealTimers();
  });

  it.each(['focus', 'online', 'poll', 'socket'])('detects a change through %s and resets only the live workspace', async (trigger) => {
    vi.mocked(api.get).mockResolvedValue({ data: first });
    const onSettled = vi.fn();
    await act(async () => {
      render(<ToastProvider><ActiveSemesterProvider userId={1}>
        <PeriodLabel />
        <ActiveSemesterWorkspace><Selection label="Live" /></ActiveSemesterWorkspace>
        <Selection label="Historical" />
        <Confirmation onSettled={onSettled} />
      </ActiveSemesterProvider></ToastProvider>);
    });
    fireEvent.click(screen.getByText('Live empty'));
    fireEvent.click(screen.getByText('Historical empty'));
    fireEvent.click(screen.getByText('Ask'));
    expect(screen.getByText('Confirm first-term change')).toBeTruthy();
    setCachedData('dashboard:dean:7:semester:1', 'outgoing timetable');

    vi.mocked(api.get).mockResolvedValue({ data: second });
    await act(async () => {
      if (trigger === 'poll') await vi.advanceTimersByTimeAsync(60_000);
      else if (trigger === 'socket') {
        scheduleResync(() => 0);
        await vi.advanceTimersByTimeAsync(1_300);
      } else window.dispatchEvent(new Event(trigger));
    });

    expect(screen.getByText('2026-2027')).toBeTruthy();
    expect(screen.getByText('Live empty')).toBeTruthy();
    expect(screen.getByText('Historical selected')).toBeTruthy();
    expect(screen.queryByText('Confirm first-term change')).toBeNull();
    expect(onSettled).toHaveBeenCalledWith(false);
    expect(getCachedData('dashboard:dean:7:semester:1')).toBeUndefined();
  });

  it('ignores an older active-semester response after a newer settings signal', async () => {
    let respondToFirst!: (response: unknown) => void;
    vi.mocked(api.get).mockReturnValueOnce(new Promise(resolve => { respondToFirst = resolve; }))
      .mockResolvedValueOnce({ data: second });
    render(<ActiveSemesterProvider userId={1}><PeriodLabel /></ActiveSemesterProvider>);
    await act(async () => {
      window.dispatchEvent(new CustomEvent(LIVE_UPDATE_EVENT, { detail: { topics: ['settings'] } }));
    });
    expect(screen.getByText('2026-2027')).toBeTruthy();
    await act(async () => { respondToFirst({ data: first }); });
    expect(screen.getByText('2026-2027')).toBeTruthy();
    expect(screen.queryByText('2025-2026')).toBeNull();
  });
});
