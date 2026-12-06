import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../../lib/api';
import type { RecoveryData, RoomTransferRequest } from '../../lib/roomRecovery';
import RoomReassignmentHistory from './RoomReassignmentHistory';

vi.mock('../../lib/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const makeChange = (
  id: number,
  overrides: Partial<RoomTransferRequest['changes'][number]> = {},
): RoomTransferRequest['changes'][number] => ({
  schedule_id: id,
  mode: 'on-site',
  course: `CS ${100 + id}`,
  section: `BSCS 1-${id}`,
  before: { room: 'RM-101', day: 'Monday', start_time: '08:00', end_time: '09:00' },
  after: { room: 'RM-202', day: 'Monday', start_time: '08:00', end_time: '09:00' },
  ...overrides,
});

const baseRequest = (overrides: Partial<RoomTransferRequest> = {}): RoomTransferRequest => ({
  id: 'req-1',
  status: 'approved',
  department: 'Computer Science',
  semester_id: 1,
  semester_label: '2025-2026 1st',
  submitted_by: 'Secretary Jane',
  submitted_at: '2026-01-10T08:00:00Z',
  dean_reviewed_at: '2026-01-10T10:00:00Z',
  reviewed_at: '2026-01-11T09:00:00Z',
  rejection_reason: null,
  schedule_ids: [1],
  changes: [makeChange(1)],
  ...overrides,
});

const baseRecovery = (periodId: number | undefined, transfers: RoomTransferRequest[]): RecoveryData => ({
  cases: [
    {
      id: 11,
      room_code: 'RM-101',
      reason: 'Ceiling repair',
      trigger: 'room_closed',
      semester_id: periodId ?? 2,
      semester_label: '2025-2026 1st',
      meeting_count: 3,
      schedule_ids: [1, 2, 3],
    },
  ],
  semester_id: periodId ?? 2,
  semesters: [
    { id: 1, academic_year: '2025-2026', semester: '1st', is_active: false },
    { id: 2, academic_year: '2025-2026', semester: '2nd', is_active: true },
  ],
  rooms: [],
  new_rooms: [],
  schedules: [],
  transfers: periodId === 1 ? transfers : [],
});

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('RoomReassignmentHistory', () => {
  it('groups and filters pending, approved, rejected, and legacy pre-workflow requests', async () => {
    const requests = [
      baseRequest({ id: 'p-1', status: 'pending_dean', department: 'IT Dept' }),
      baseRequest({ id: 'a-1', status: 'approved', department: 'CS Dept' }),
      baseRequest({ id: 'r-1', status: 'rejected_by_dean', department: 'Math Dept', rejection_reason: 'Room reserved.' }),
      baseRequest({ id: 'l-1', status: 'applied', department: 'Bio Dept', reviewed_at: null }),
    ];

    vi.mocked(api.get).mockImplementation(async (_url, config) => ({
      data: baseRecovery((config?.params as { semester_id?: number } | undefined)?.semester_id, requests),
    }));

    render(<RoomReassignmentHistory onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Room Reassignment History' });
    expect(
      await within(dialog).findByText(
        'Choose a past academic period above to review its recovery incidents and room reassignment requests.',
      ),
    ).toBeTruthy();

    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Academic period' }), {
      target: { value: '1' },
    });

    expect(await within(dialog).findByText('IT Dept')).toBeTruthy();
    expect(within(dialog).getByRole('heading', { name: 'Pending approval' })).toBeTruthy();
    expect(within(dialog).getByRole('heading', { name: 'Approved' })).toBeTruthy();
    expect(within(dialog).getByRole('heading', { name: 'Rejected' })).toBeTruthy();
    expect(within(dialog).getByRole('heading', { name: 'Legacy records' })).toBeTruthy();
    expect(within(dialog).getByText('Recorded prior to approval workflow')).toBeTruthy();

    // Filter to Legacy only (auto-expanded when 1 visible item remains)
    fireEvent.click(within(dialog).getByRole('tab', { name: /Legacy/ }));
    const bioCard = within(dialog).getByRole('article', { name: 'Bio Dept room reassignment request' });
    expect(within(dialog).queryByText('IT Dept')).toBeNull();
    expect(within(dialog).queryByText('CS Dept')).toBeNull();
    expect(within(bioCard).getAllByText('RM-101').length).toBeGreaterThanOrEqual(1);
    expect(within(bioCard).getAllByText('RM-202').length).toBeGreaterThanOrEqual(1);

    // Switch back to All and toggle Expand all / Collapse all
    fireEvent.click(within(dialog).getByRole('tab', { name: /All/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Expand all' }));
    expect(within(dialog).getAllByRole('button', { expanded: true })).toHaveLength(4);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Collapse all' }));
    expect(within(dialog).queryAllByRole('button', { expanded: true })).toHaveLength(0);
  });

  it('handles 1, 10, and 25+ affected meetings with pagination and preserves unknown historical values accurately', async () => {
    const oneMeeting = baseRequest({
      id: 'one',
      status: 'approved',
      department: 'Single Class Dept',
      changes: [makeChange(1)],
    });
    const tenMeetings = baseRequest({
      id: 'ten',
      status: 'pending_dean',
      department: 'Ten Class Dept',
      changes: Array.from({ length: 10 }, (_, idx) => makeChange(idx + 10)),
    });
    const twentyFiveMeetings = baseRequest({
      id: 'twenty-five',
      status: 'applied',
      department: 'Large Batch Dept',
      submitted_by: 'Submitter unavailable',
      changes: [
        makeChange(100, {
          course: 'Unknown course',
          section: 'Unknown section',
          mode: 'online',
          before: { room: 'Online', day: 'Tuesday', start_time: '13:00', end_time: '14:00' },
          after: { room: 'Online', day: 'Tuesday', start_time: '13:00', end_time: '14:00' },
        }),
        ...Array.from({ length: 25 }, (_, idx) =>
          makeChange(idx + 101, {
            preview_schedule: {
              id: idx + 101,
              semester_id: 1,
              department_id: 1,
              course_id: idx + 1,
              section_id: idx + 1,
              room_id: 1,
              day: 'Monday',
              start_time: '08:00',
              end_time: '09:00',
              status: 'approved',
              meeting_type: 'laboratory',
              course: { course_code: `CS ${201 + idx}`, course_name: `Lab Course ${idx + 1}` },
            } as NonNullable<RoomTransferRequest['changes'][number]['preview_schedule']>,
          })),
      ],
    });

    vi.mocked(api.get).mockImplementation(async (_url, config) => ({
      data: baseRecovery((config?.params as { semester_id?: number } | undefined)?.semester_id, [oneMeeting, tenMeetings, twentyFiveMeetings]),
    }));

    render(<RoomReassignmentHistory onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Room Reassignment History' });
    await within(dialog).findByRole('option', { name: '1st Semester, AY 2025-2026' });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Academic period' }), {
      target: { value: '1' },
    });

    const largeCard = (await within(dialog).findByText('Large Batch Dept')).closest('article')!;
    expect(within(largeCard).getByText('Submitter unavailable')).toBeTruthy();
    expect(within(largeCard).getByText('25 affected meetings')).toBeTruthy();
    expect(within(largeCard).getByText('+1 linked online')).toBeTruthy();

    // Expand 26-row request -> shows 10 rows per page + pagination
    fireEvent.click(within(largeCard).getByRole('button', { expanded: false }));
    expect(within(largeCard).getByText('Unknown course')).toBeTruthy();
    expect(within(largeCard).getByText('Unknown section')).toBeTruthy();
    expect(within(largeCard).getByText('Linked online session')).toBeTruthy();
    expect(within(largeCard).getByText('Lab Course 1')).toBeTruthy();
    expect(within(largeCard).queryByText('Lab Course 20')).toBeNull();

    // Switch page size to 25 and confirm readability across pages
    fireEvent.change(within(largeCard).getByRole('combobox', { name: 'Rows per page' }), {
      target: { value: '25' },
    });
    expect(await within(largeCard).findByText('Lab Course 20')).toBeTruthy();

    // 1-meeting and 10-meeting cards stay unpaginated when expanded
    const singleCard = within(dialog).getByText('Single Class Dept').closest('article')!;
    fireEvent.click(within(singleCard).getByRole('button', { expanded: false }));
    expect(within(singleCard).queryByRole('combobox', { name: 'Rows per page' })).toBeNull();

    const tenCard = within(dialog).getByText('Ten Class Dept').closest('article')!;
    fireEvent.click(within(tenCard).getByRole('button', { expanded: false }));
    expect(within(tenCard).queryByRole('combobox', { name: 'Rows per page' })).toBeNull();
    expect(within(tenCard).getByText('CS 119')).toBeTruthy();
  });

  it('recovers from API errors via Retry and displays empty period message cleanly', async () => {
    vi.mocked(api.get)
      .mockRejectedValueOnce({ response: { data: { message: 'History unavailable.' } } })
      .mockResolvedValue({ data: { ...baseRecovery(1, []), cases: [], transfers: [] } });

    render(<RoomReassignmentHistory onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Room Reassignment History' });
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(within(dialog).getByText('History unavailable.')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(within(dialog).queryByRole('alert')).toBeNull());
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Academic period' }), {
      target: { value: '1' },
    });
    expect(await within(dialog).findByText('No room reassignment records for this period.')).toBeTruthy();
  });

  it('contains absolutely positioned sr-only labels inside the modal scroll container so the backdrop cannot scroll the header off-screen', async () => {
    const req = baseRequest({ id: 'rel-1', status: 'approved', department: 'IT Dept' });
    vi.mocked(api.get).mockImplementation(async (_url, config) => ({
      data: baseRecovery((config?.params as { semester_id?: number } | undefined)?.semester_id, [req]),
    }));

    render(<RoomReassignmentHistory onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Room Reassignment History' });
    await within(dialog).findByRole('option', { name: '1st Semester, AY 2025-2026' });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Academic period' }), {
      target: { value: '1' },
    });

    const srRoomHint = await within(dialog).findByText('(new room)');
    expect(dialog.className).toContain('relative');
    expect(srRoomHint.closest('div')?.className).toContain('relative');
    const scroller = within(dialog).getByRole('region', { name: 'Room recovery incidents' }).parentElement!;
    expect(scroller.className).toContain('relative');
    expect(scroller.className).toContain('sm:overflow-y-auto');
    expect(scroller.className).toContain('sm:overscroll-contain');
  });
});
