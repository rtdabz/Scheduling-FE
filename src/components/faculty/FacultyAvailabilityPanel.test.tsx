import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import FacultyAvailabilityPanel from './FacultyAvailabilityPanel';
import type { AvailabilityResponse } from './facultyAvailability';

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('../../lib/api', () => ({ default: { get, put } }));
vi.mock('../../lib/liveUpdates', () => ({ publishLiveTopics: vi.fn() }));

const initial: AvailabilityResponse = {
  faculty_id: 10, employment_type: 'part-time', opening_time: '07:00:00', closing_time: '21:00:00',
  availability_revision: 'before', max_windows: 2, availabilities: [],
  standard_availabilities: [{ day_index: 0, start_time: '17:30:00', end_time: '20:30:00' }],
};
const renderPanel = () => render(<FacultyAvailabilityPanel facultyId={10} facultyName="Sample Instructor" employmentType="part-time" canEdit />);
const openEditor = async () => {
  renderPanel();
  fireEvent.click(await screen.findByRole('button', { name: 'Add window' }));
  return screen.getByRole('dialog', { name: 'Teaching Availability' });
};
const addOn = (dialog: HTMLElement, day: string) => within(within(dialog).getByRole('heading', { name: day }).parentElement!)
  .getByRole('button', { name: 'Add window' });
const pickTime = (dialog: HTMLElement, name: string, hour: string, minute: string) => {
  const editor = within(dialog);
  fireEvent.click(editor.getByRole('button', { name }));
  const picker = within(editor.getByRole('group', { name: `Pick ${name}` }));
  fireEvent.click(within(picker.getByRole('listbox', { name: 'Hour' })).getByRole('option', { name: hour }));
  fireEvent.click(within(picker.getByRole('listbox', { name: 'Minute' })).getByRole('option', { name: minute }));
  fireEvent.click(picker.getByRole('button', { name: 'Set time' }));
};

beforeEach(() => {
  vi.resetAllMocks();
  get.mockResolvedValue({ data: initial });
});
afterEach(cleanup);

it('can retry an availability load in the same details panel', async () => {
  get.mockRejectedValueOnce({ response: { status: 500, data: { message: 'Availability is temporarily unavailable.' } } });
  renderPanel();
  expect(await screen.findByRole('alert')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('button', { name: 'Add window' })).toBeTruthy();
  expect(get).toHaveBeenCalledTimes(2);
});

it('offers Retry when the availability read is still pending after 15 seconds', () => {
  vi.useFakeTimers();
  try {
    get.mockReturnValueOnce(new Promise(() => {}));
    renderPanel();
    expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');

    act(() => { vi.advanceTimersByTime(15_000); });
    expect(get.mock.calls[0][1].signal.aborted).toBe(true);
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

it('prefills a different gap, focuses the new row, and freezes controls while saving', async () => {
  let finishSave: (response: { data: AvailabilityResponse }) => void = () => {};
  put.mockImplementation(() => new Promise(resolve => { finishSave = resolve; }));
  const dialog = await openEditor();
  const editor = within(dialog);
  const save = editor.getByRole('button', { name: 'Save Availability' });
  expect(save.matches(':disabled')).toBe(true);
  fireEvent.click(addOn(dialog, 'Monday'));
  expect(document.activeElement).toBe(editor.getByRole('button', { name: 'Monday window start' }));
  pickTime(dialog, 'Monday window end', '9 AM', '00');
  fireEvent.click(addOn(dialog, 'Monday'));
  expect(editor.getByRole('button', { name: 'Monday window start 2' }).textContent).toBe('9:00 AM');
  expect(addOn(dialog, 'Tuesday').matches(':disabled')).toBe(true);
  expect(editor.getByText('You can save up to 2 added windows.', { exact: false })).toBeTruthy();

  fireEvent.click(save);
  expect(dialog.getAttribute('aria-busy')).toBe('true');
  expect(editor.getByRole('button', { name: 'Monday window end 1' }).matches(':disabled')).toBe(true);
  expect(editor.getByRole('button', { name: 'Remove Monday window 1' }).matches(':disabled')).toBe(true);
  expect(editor.getByRole('button', { name: 'Close modal' }).matches(':disabled')).toBe(true);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.getByRole('dialog', { name: 'Teaching Availability' })).toBe(dialog);

  await act(async () => { finishSave({ data: { ...initial, availabilities: [{ day_index: 0, start_time: '07:00:00', end_time: '09:00:00' }] } }); });
  expect(screen.queryByRole('dialog', { name: 'Teaching Availability' })).toBeNull();
});

it('lets staff pick a precise time by keyboard within operating hours', async () => {
  get.mockResolvedValue({ data: { ...initial, opening_time: '07:15:00' } });
  const dialog = await openEditor();
  const editor = within(dialog);
  fireEvent.click(addOn(dialog, 'Monday'));
  const start = editor.getByRole('button', { name: 'Monday window start' });
  fireEvent.click(start);
  const picker = within(editor.getByRole('group', { name: 'Pick Monday window start' }));
  const hours = picker.getByRole('listbox', { name: 'Hour' });
  const minutes = picker.getByRole('listbox', { name: 'Minute' });
  expect(document.activeElement).toBe(hours);
  expect(within(hours).queryByRole('option', { name: '6 AM' })).toBeNull();
  expect(within(minutes).queryByRole('option', { name: '14' })).toBeNull();
  fireEvent.keyDown(hours, { key: 'ArrowDown' });
  expect(within(hours).getByRole('option', { name: '8 AM', selected: true })).toBeTruthy();
  fireEvent.keyDown(minutes, { key: 'ArrowDown' });
  fireEvent.keyDown(minutes, { key: 'Enter' });
  expect(start.textContent).toBe('8:16 AM');
  expect(document.activeElement).toBe(start);

  fireEvent.click(start);
  fireEvent.keyDown(editor.getByRole('listbox', { name: 'Hour' }), { key: 'Escape' });
  expect(editor.queryByRole('group', { name: 'Pick Monday window start' })).toBeNull();
  expect(start.textContent).toBe('8:16 AM');
});

it('preserves the draft and merges newer windows for review before retrying a stale save', async () => {
  const latest = { ...initial, availability_revision: 'updated', availabilities: [{ id: 1, day_index: 1, start_time: '09:00:00', end_time: '10:00:00' }] };
  put.mockRejectedValueOnce({ response: { status: 409, data: { current_availability: latest } } })
    .mockResolvedValueOnce({ data: latest });
  const dialog = await openEditor();
  const editor = within(dialog);
  const save = editor.getByRole('button', { name: 'Save Availability' });
  fireEvent.click(addOn(dialog, 'Monday'));
  pickTime(dialog, 'Monday window end', '9 AM', '00');
  fireEvent.click(save);

  const review = await editor.findByRole('button', { name: 'Review merged windows' });
  expect(editor.getByRole('button', { name: 'Monday window end' }).textContent).toBe('9:00 AM');
  expect(save.matches(':disabled')).toBe(true);
  fireEvent.click(review);
  expect(editor.getByRole('button', { name: 'Tuesday window start' }).textContent).toBe('9:00 AM');
  expect(put).toHaveBeenCalledTimes(1);
  await act(async () => { fireEvent.click(save); });
  expect(put).toHaveBeenLastCalledWith('/faculties/10/availabilities', {
    expected_revision: 'updated',
    availabilities: [
      { day_index: 1, start_time: '09:00', end_time: '10:00' },
      { day_index: 0, start_time: '07:00', end_time: '09:00' },
    ],
  });
});

it('associates server validation errors with their draft rows', async () => {
  put.mockRejectedValue({ response: { status: 422, data: { errors: {
    'availabilities.0.end_time': ['Monday end needs review.'],
    'availabilities.1.start_time': ['Tuesday start needs review.'],
  } } } });
  const dialog = await openEditor();
  const editor = within(dialog);
  fireEvent.click(addOn(dialog, 'Monday'));
  fireEvent.click(addOn(dialog, 'Tuesday'));
  fireEvent.click(editor.getByRole('button', { name: 'Save Availability' }));
  await editor.findByRole('alert');
  const mondayError = editor.getByRole('button', { name: 'Monday window end' }).getAttribute('aria-describedby')?.split(' ').at(-1);
  const tuesdayError = editor.getByRole('button', { name: 'Tuesday window start' }).getAttribute('aria-describedby')?.split(' ').at(-1);
  expect(document.getElementById(mondayError ?? '')?.textContent).toContain('Monday end needs review.');
  expect(document.getElementById(tuesdayError ?? '')?.textContent).toContain('Tuesday start needs review.');
});
