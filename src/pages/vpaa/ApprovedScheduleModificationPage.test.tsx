// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ApprovedScheduleModificationPage from './ApprovedScheduleModificationPage';

const { get, post, patch, publish } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), publish: vi.fn() }));
vi.mock('../../lib/api', () => ({ default: { get, post, patch } }));
vi.mock('../../lib/liveUpdates', () => ({ publishLiveTopics: publish }));
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast: { success: vi.fn() } }) }));

const route = '/schedule-submissions/4/modification';
const room = { id: 10, room_code: 'IT 101', room_type: 'lecture' };
const meeting = (id: number, day: string) => ({
  id, day, start_time: '08:00:00', end_time: '09:00:00', status: 'finalized', mode: 'on-site',
  room_id: room.id, room, course: { course_code: `IT ${id}` }, section: { id: 3, section_name: 'BSIT 1A' },
});
const moved = { day: 'Tuesday', start_time: '09:00:00', end_time: '10:00:00', room_id: room.id };

function openEditor() {
  return render(
    <MemoryRouter initialEntries={['/schedules/approval/4/modify?semester=2']}>
      <Routes>
        <Route path="/schedules/approval/:submissionId/modify" element={<ApprovedScheduleModificationPage />} />
        <Route path="/schedules/approval" element={<div>Approved queue</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('approved schedule modification', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    get.mockResolvedValue({ data: {} });
    post.mockImplementation((path: string) => Promise.resolve({ data: { data: path === route ? {
      id: 'draft-1', revision: 0, placements: {},
      semester: { id: 2, academic_year: '2026-2027', semester: '1st' },
      schedules: [meeting(1, 'Monday'), meeting(2, 'Tuesday')], rooms: [room],
    } : { history_version_id: 5 } } }));
  });
  afterEach(cleanup);

  it('keeps a cancelled or rejected drag in place and validates drop targets', async () => {
    const { container } = openEditor();
    const card = await screen.findByRole('button', { name: /^IT 1 lecture/ });
    const track = screen.getByRole('region', { name: 'Tuesday, 1 class' }).querySelector('[data-row-key]') as HTMLElement;
    expect(track).not.toBeNull();
    track.getBoundingClientRect = () => ({ left: 0, width: 810 } as DOMRect);
    card.getBoundingClientRect = () => ({ left: 0, width: 60 } as DOMRect);
    const dataTransfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
    const drag = (name: string, target: HTMLElement, clientX = 0) => {
      const event = new MouseEvent(name, { bubbles: true, cancelable: true, clientX });
      Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
      fireEvent(target, event);
    };
    drag('dragstart', card);
    drag('dragover', track, 800);
    expect(screen.getByText('Unavailable drop target')).toBeTruthy();
    drag('dragend', card);
    expect(patch).not.toHaveBeenCalled();
    expect(screen.queryByText('Unavailable drop target')).toBeNull();

    patch.mockRejectedValueOnce({ response: { status: 422, data: { violations: [{ message: 'IT 101 is already booked.' }] } } });
    drag('dragstart', card);
    drag('dragover', track, 120);
    expect(dataTransfer.dropEffect).toBe('move');
    drag('drop', track, 120);
    await screen.findByText('IT 101 is already booked.');
    expect(patch).toHaveBeenCalledWith(`${route}/draft-1`, {
      expected_active_semester_id: 2, revision: 0, meeting: { id: 1, day: 'Tuesday', start_time: '09:00', room_id: room.id },
    });
    expect(container.querySelector('[aria-label="Monday, 1 class"] [data-schedule-id="1"]')).toBeTruthy();
  });

  it('offers an accessible placement form and requires a reason before publishing the reviewed draft', async () => {
    patch.mockResolvedValueOnce({ data: { data: { id: 'draft-1', revision: 1, placements: { 1: moved } } } });
    openEditor();
    fireEvent.click(await screen.findByRole('button', { name: /^IT 1 lecture/ }));
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: 'Tuesday' } });
    fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '09:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check and move' }));
    const review = await screen.findByRole('button', { name: 'Review changes (1)' });
    fireEvent.click(review);
    expect(screen.getByRole('table', { name: 'Class placement changes' }).textContent).toContain('Monday');
    const confirm = screen.getByRole('button', { name: 'Confirm and publish' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Modification reason'), { target: { value: 'Room availability' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(post).toHaveBeenCalledWith(`${route}/draft-1/confirm`, {
      expected_active_semester_id: 2, revision: 1, reason: 'Room availability', confirmed: true,
    }));
    await screen.findByText('Approved queue');
    expect(publish).toHaveBeenCalledWith(['schedules', 'approvals', 'assignments', 'faculty']);
  });
});
