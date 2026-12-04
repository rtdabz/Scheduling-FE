import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RoomDetailModal from './RoomDetailModal';
import api from '../../lib/api';

vi.mock('../../lib/api', () => ({ default: { get: vi.fn() } }));
vi.mock('./RoomDetailContent', () => ({ default: ({ room, schedules, isLoading }: {
  room: { room_code: string } | null; schedules: { id: number }[]; isLoading: boolean;
}) => <div>{isLoading ? 'Loading room' : `${room?.room_code}: ${schedules.map((s) => s.id).join(',')}`}</div> }));

const room = (id: number) => ({ id, room_code: `R${id}`, building: 'Main', room_type: 'lecture' as const,
  status: 'available' as const, department_id: null, department: null });
const meeting = (id: number, status = 'approved') => ({
  id, status, semester_id: 1, section_id: 1, course_id: 1, faculty_id: null, room_id: 1,
  department_id: 1, day: 'Monday' as const, start_time: '08:00', end_time: '09:00', mode: 'on-site',
});

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('room timetable data readiness', () => {
  it('waits for complete room data instead of printing truncated cached schedules', async () => {
    let complete!: (value: unknown) => void;
    vi.mocked(api.get).mockImplementation((url) => url === '/rooms/1'
      ? Promise.resolve({ data: room(1) })
      : new Promise((resolve) => { complete = resolve; }));
    render(<RoomDetailModal isOpen semesterId={1} roomId={1} onClose={vi.fn()} initialRoom={room(1)} initialSchedules={[meeting(10)]} initialSchedulesComplete={false} />);
    expect(screen.getByText('Loading room')).toBeTruthy();
    await act(async () => { complete({ data: [meeting(10), meeting(11), meeting(12, 'draft')] }); });
    expect(await screen.findByText('R1: 10,11')).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/schedules', {
      params: { view: 'published', room_id: 1, semester_id: 1, per_page: 1000 },
    });
  });

  it.each(['list', 'grid'] as const)('filters supplied schedules before the %s view can display or print them', async (view) => {
    const statuses = ['approved', 'faculty_assignment', 'reassignment', 'finalized', 'draft', 'completed',
      'submitted', 'approved_by_dean', 'conditionally_approved', 'revision', 'rejected', 'rejected_by_dean', 'unknown'];
    render(<RoomDetailModal isOpen semesterId={1} roomId={1} onClose={vi.fn()} initialRoom={room(1)}
      initialViewMode={view} initialSchedules={statuses.map((status, index) => meeting(index + 1, status))} />);
    expect(await screen.findByText('R1: 1,2,3,4')).toBeTruthy();
    expect(api.get).not.toHaveBeenCalled();
  });

  it('discards a delayed timetable when the semester changes for the same room', async () => {
    let complete!: (value: unknown) => void;
    vi.mocked(api.get).mockImplementation((_, config) => (config?.params as { semester_id?: number } | undefined)?.semester_id === 1
      ? new Promise(resolve => { complete = resolve; })
      : Promise.resolve({ data: [{ ...meeting(20), semester_id: 2 }, meeting(10)] }));
    const close = vi.fn();
    const { rerender } = render(<RoomDetailModal isOpen semesterId={1} roomId={1} onClose={close}
      initialRoom={room(1)} initialSchedulesComplete={false} />);
    rerender(<RoomDetailModal isOpen semesterId={2} roomId={1} onClose={close}
      initialRoom={room(1)} initialSchedulesComplete={false} />);
    await screen.findByText('R1: 20');
    await act(async () => { complete({ data: [meeting(10)] }); });
    expect(screen.getByText('R1: 20')).toBeTruthy();
    expect(close).not.toHaveBeenCalled();
  });

  it('does not refetch forever when optional initial schedules are omitted', async () => {
    vi.mocked(api.get).mockImplementation(async (url) => ({ data: url === '/rooms/1' ? room(1) : [] }));
    render(<RoomDetailModal isOpen semesterId={1} roomId={1} onClose={vi.fn()} />);
    await screen.findByText('R1:');
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('ignores a previous room request that finishes after switching rooms', async () => {
    let oldRoom!: (value: unknown) => void;
    vi.mocked(api.get).mockImplementation((url, config) => {
      if (url === '/rooms/1') return new Promise((resolve) => { oldRoom = resolve; });
      return Promise.resolve({ data: url === '/rooms/2' ? room(2)
        : [meeting((config?.params as { room_id: number }).room_id * 10)] });
    });
    const close = vi.fn();
    const { rerender } = render(<RoomDetailModal isOpen semesterId={1} roomId={1} onClose={close} />);
    rerender(<RoomDetailModal isOpen semesterId={1} roomId={2} onClose={close} />);
    await screen.findByText('R2: 20');
    await act(async () => { oldRoom({ data: room(1) }); });
    expect(screen.getByText('R2: 20')).toBeTruthy();
    expect(close).not.toHaveBeenCalled();
  });

  it('does not close the current room when an obsolete request fails', async () => {
    let fail!: (reason: Error) => void;
    vi.mocked(api.get).mockImplementation((url) => {
      if (url === '/rooms/1') return new Promise((_resolve, reject) => { fail = reject; });
      return Promise.resolve({ data: url === '/rooms/2' ? room(2) : [] });
    });
    const close = vi.fn();
    const { rerender } = render(<RoomDetailModal isOpen semesterId={1} roomId={1} onClose={close} />);
    rerender(<RoomDetailModal isOpen semesterId={1} roomId={2} onClose={close} />);
    await screen.findByText('R2:');
    await act(async () => { fail(new Error('Old request failed')); });
    await waitFor(() => expect(close).not.toHaveBeenCalled());
  });
});
