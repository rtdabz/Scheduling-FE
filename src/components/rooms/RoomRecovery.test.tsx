import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useSearchParams } from 'react-router-dom';
import TopBar from '../../pages/ClassSchedules/SchedulerPanel/TopBar';
import WorkflowGuideButton from '../help/WorkflowGuideButton';
import RoomReassignmentPanel from './RoomReassignmentPanel';
import RoomRecoveryAlerts from './RoomRecoveryAlerts';
import api from '../../lib/api';
import * as liveSocket from '../../lib/liveSocket';
import type { RecoveryRoom } from '../../lib/roomRecovery';

vi.mock('../../lib/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
let userId: number;
vi.mock('../../lib/storedUser', () => ({ getStoredUser: () => ({ id: userId, role: 'secretary' }), hasStoredCapability: () => true }));
vi.mock('../../lib/liveUpdates', () => ({ publishLiveTopics: vi.fn(), LIVE_UPDATE_EVENT: 'wicars:live-update' }));
const data = {
  cases: [{ id: 2, room_code: 'Lab 1', reason: 'Maintenance', semester_id: 1, semester_label: '2026-2027 1st', meeting_count: 1, schedule_ids: [11] }],
  semester_id: 1, semesters: [{ id: 1, academic_year: '2026-2027', semester: '1st' }],
  rooms: [{ id: 1, room_code: 'Lab 1', room_type: 'laboratory', status: 'not available', department_id: 4 }, { id: 2, room_code: 'Lab 2', room_type: 'laboratory', status: 'available', department_id: 4 }],
  new_rooms: [], schedules: [{ id: 11, course: 'SCI101', section: 'A', room: 'Lab 1', day: 'Monday', start_time: '08:00', end_time: '09:00', meeting_type: 'laboratory', status: 'draft', needs_attention: true, department_id: 4, room_status: 'not available', attention_reason: 'Room unavailable', required_room_type: 'laboratory' }],
};
const row = { id: 11, room_id: 1, day: 'Monday', start_time: '08:00', end_time: '09:00' };
const plan = { plan_id: 'plan-1', groups: [{ key: 'single-11', before: [row], after: [{ ...row, room_id: 2 }] }], unresolved: [], search_limit_reached: false, expires_at: new Date(Date.now() + 20 * 60_000).toISOString() };
const pendingTransfer = { id: 'plan-1', status: 'pending_dean', department: 'Science', semester_id: 1,
  semester_label: '2026-2027 1st', submitted_by: 'Secretary', submitted_at: '2026-10-23T02:00:00Z', reviewed_at: null,
  rejection_reason: null, schedule_ids: [11], changes: [{ schedule_id: 11, course: 'SCI101', section: 'A',
    before: { room: 'Lab 1', day: 'Monday', start_time: '08:00', end_time: '09:00' },
    after: { room: 'Lab 2', day: 'Monday', start_time: '08:00', end_time: '09:00' } }] };
beforeEach(() => { userId = 1; vi.mocked(api.get).mockResolvedValue({ data }); vi.mocked(api.post).mockResolvedValue({ data: plan }); });
afterEach(() => { cleanup(); sessionStorage.clear(); vi.resetAllMocks(); });
const panel = () => render(<MemoryRouter initialEntries={['/?recovery=2&recovery_semester=1']}><RoomReassignmentPanel /></MemoryRouter>);

async function openDepartmentRoomPicker() {
  fireEvent.click(await screen.findByRole('button', { name: 'Transfer' }));
  const picker = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Department room' });
  await waitFor(() => expect(picker.disabled).toBe(false));
  return picker;
}

const toolbarProps = {
  sections: [], selectedSectionId: '', isSectionDropdownOpen: false, setIsSectionDropdownOpen: vi.fn(),
  handleSectionSelect: vi.fn(), groupedSections: [], currentStatus: 'draft', isPhase1Completed: false,
  isPhase2Active: false, isPhase2Completed: false, totalScheduled: 0, totalSubjects: 0,
  assignedSlotsCount: 0, totalSlotsCount: 0, unassignedSlotsCount: 0, departmentSectionProgress: [],
  sectionFinalizeCandidates: [], sectionReassignCandidates: [], departmentTotalSections: 0,
  departmentDoneSections: 0, departmentRemainingSections: 0, departmentReadyToSubmit: false,
  departmentHasSubmittedSchedule: false, departmentHasWithdrawableSubmission: false,
  departmentWithdrawalStage: 'dean_review', handleSubmitForApproval: vi.fn(), handleWithdrawSubmission: vi.fn(),
  canWithdrawSubmission: false, isWithdrawingSubmission: false, onPrint: vi.fn(),
  clearableSectionInstructorCount: 0, clearableDepartmentInstructorCount: 0, isClearingSectionInstructors: false,
  canUpdateSchedule: true, canSubmitSchedule: false, canAssignInstructor: false, isEditingSection: false,
  isFinalizing: false, handleEditSection: vi.fn().mockResolvedValue(undefined),
  handleFinalize: vi.fn().mockResolvedValue(undefined), sectionSchedules: [],
} satisfies ComponentProps<typeof TopBar>;

function ToolbarWithTransfers() {
  const [, setParams] = useSearchParams();
  const [pending, setPending] = useState(0);
  return <><TopBar {...toolbarProps} pendingRoomTransferCount={pending} onOpenRoomTransfer={() => setParams({ recovery: 'open', recovery_semester: '1' })} /><RoomReassignmentPanel semesterId={1} onPendingCountChange={setPending} /></>;
}

describe('Room recovery workflow', () => {
  it('restores selected schedules, the destination and proposal choices after a reload', async () => {
    const second = { ...data.schedules[0], id: 12, course: 'SCI102' };
    const roomData = { ...data, schedules: [...data.schedules, second] };
    vi.mocked(api.get).mockImplementation(async url => ({ data: url.endsWith('/occupancy') ? [] : roomData }));
    const page = panel();
    fireEvent.click(await screen.findByRole('checkbox', { name: /^Select SCI102/ }));
    fireEvent.change(await openDepartmentRoomPicker(), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview transfer' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Transfer SCI101 A' }));

    page.unmount();
    panel();
    expect(await screen.findByRole('region', { name: 'Lab 2 timetable' })).toBeTruthy();
    expect((screen.getByRole('combobox', { name: 'Department room' }) as HTMLSelectElement).value).toBe('2');
    expect((screen.getByRole('checkbox', { name: 'Transfer SCI101 A' }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText('0 of 1 classes selected for transfer')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to schedules' }));
    expect((screen.getByRole('checkbox', { name: /^Select SCI101/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('checkbox', { name: /^Select SCI102/ }) as HTMLInputElement).checked).toBe(true);
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/room-recovery/preview', expect.objectContaining({ schedule_ids: [11, 12] }));
  });

  it('keeps a cleared schedule selection after reload and starts fresh for another account', async () => {
    const page = panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Clear' }));
    page.unmount();

    const restored = panel();
    expect((await screen.findByRole('checkbox', { name: /^Select SCI101/ }) as HTMLInputElement).checked).toBe(false);
    restored.unmount();

    userId = 2;
    panel();
    expect((await screen.findByRole('checkbox', { name: /^Select SCI101/ }) as HTMLInputElement).checked).toBe(true);
  });

  it('keeps the selection when the saved preview has expired', async () => {
    const page = panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Find suitable rooms' }));
    await screen.findByRole('button', { name: 'Submit for approval' });
    page.unmount();

    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(plan.expires_at) + 1);
    try {
      panel();
      expect(await screen.findByText(/Your saved preview expired/)).toBeTruthy();
      expect((screen.getByRole('checkbox', { name: /^Select SCI101/ }) as HTMLInputElement).checked).toBe(true);
      expect(screen.queryByRole('button', { name: 'Submit for approval' })).toBeNull();
    } finally {
      now.mockRestore();
    }
  });

  it('keeps eligible selections when a saved replacement room becomes unavailable', async () => {
    const page = panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Find suitable rooms' }));
    await screen.findByRole('button', { name: 'Submit for approval' });
    page.unmount();

    vi.mocked(api.get).mockResolvedValue({ data: { ...data, rooms: [data.rooms[0], { ...data.rooms[1], status: 'not available' }] } });
    panel();
    expect(await screen.findByText(/Schedules or rooms changed/)).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: /^Select SCI101/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole('button', { name: 'Submit for approval' })).toBeNull();
  });

  it('reuses the confirmation modal and cancels without submitting or closing the transfer review', async () => {
    panel();
    fireEvent.click(await screen.findByText('Find suitable rooms'));
    fireEvent.click(await screen.findByRole('button', { name: 'Submit for approval' }));
    const confirmation = screen.getByRole('dialog', { name: 'Submit room schedule reassignment' });
    expect(within(confirmation).getByText('Are you sure you want to submit this room schedule reassignment for approval?')).toBeTruthy();
    expect(api.post).toHaveBeenCalledTimes(1); // Only the read-only preview request.
    const controls = within(confirmation).getAllByRole('button');
    await waitFor(() => expect(document.activeElement).toBe(controls[0]));
    controls[controls.length - 1].focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(controls[0]);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Submit room schedule reassignment' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Reassign Room Schedule' })).toBeTruthy();
    expect(api.post).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Submit room schedule reassignment' })).getByRole('button', { name: 'Cancel' }));
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('offers Apply changes for draft schedules and applies them after the same confirmation', async () => {
    const transferred = vi.fn();
    vi.mocked(api.get).mockImplementation(async url => {
      if (url.startsWith('/room-requests/rooms/')) return { data: { semester: { id: 1 }, occupied: [] } };
      return { data: url.endsWith('/occupancy') ? [] : data };
    });
    vi.mocked(api.post).mockResolvedValueOnce({ data: { ...plan, groups: [{ ...plan.groups[0], workflow: 'apply' }] } });
    render(<MemoryRouter initialEntries={['/?recovery=2&recovery_semester=1']}><RoomReassignmentPanel onTransferred={transferred} /></MemoryRouter>);
    fireEvent.change(await openDepartmentRoomPicker(), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview transfer' }));
    expect(await screen.findByText('Draft schedule · Applies immediately')).toBeTruthy();
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Submit for approval' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));
    const confirmation = screen.getByRole('dialog', { name: 'Apply room schedule reassignment' });
    vi.mocked(api.post).mockResolvedValueOnce({ data: { message: 'Room schedule reassignment applied to the draft schedule.', applied: true, status: 'applied_draft' } });
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Apply changes' }));
    expect(await screen.findByText('Room schedule reassignment applied to the draft schedule.')).toBeTruthy();
    expect(api.post).toHaveBeenLastCalledWith('/room-recovery/plans/plan-1/submit', { group_keys: ['single-11'] });
    expect(transferred).toHaveBeenCalledTimes(1);
  });

  it('automatically assigns the draft room and shows the Reassignment class proposal in the table', async () => {
    const temporarilyOnline = { ...data.schedules[0], mode: 'online', temporarily_online: true,
      room: 'Online (temporary, Lab 1 unavailable)', attention_reason: 'Temporarily online: room unavailable' };
    const submitted = { ...temporarilyOnline, status: 'reassignment' };
    const draft = { ...temporarilyOnline, id: 12, course: 'SCI102', day: 'Tuesday' };
    const blocked = { ...temporarilyOnline, id: 13, course: 'SCI103', revision_required: true, status: 'submitted' };
    const draftRow = { ...row, id: 12, room_id: null, mode: 'online', day: 'Tuesday' };
    const resolved = { ...draft, mode: 'on-site', temporarily_online: false, needs_attention: false, room: 'Lab 2' };
    const waiting = { ...submitted, pending_transfer_id: 'remaining', pending_transfer_status: 'pending_dean' };
    const waitingTransfer = { ...pendingTransfer, id: 'remaining',
      changes: [{ ...pendingTransfer.changes[0], before: { ...pendingTransfer.changes[0].before, room: submitted.room } }] };
    const initialData = { ...data, cases: [], schedules: [submitted, draft, blocked] };
    vi.mocked(api.get).mockResolvedValue({ data: initialData });
    vi.mocked(api.post).mockResolvedValueOnce({ data: { ...plan,
      groups: [
        { ...plan.groups[0], workflow: 'approval' },
        { key: 'single-12', before: [draftRow], after: [{ ...draftRow, room_id: 2, mode: 'on-site' }], workflow: 'apply' },
      ],
      unresolved: [{ schedule_ids: [13], reason: 'Revise SCI103 first.', reason_code: 'revision_required' }],
    } });
    vi.mocked(api.post).mockImplementationOnce(async () => {
      vi.mocked(api.get).mockResolvedValue({ data: { ...initialData, schedules: [submitted, resolved, blocked] } });
      return { data: { message: 'Draft room assigned.', applied: true, remaining_plan_id: 'remaining' } };
    });
    panel();
    fireEvent.click(await screen.findByText('Find suitable rooms'));
    expect(await screen.findByText('Draft room assigned.')).toBeTruthy();
    expect(api.post).toHaveBeenNthCalledWith(2, '/room-recovery/plans/plan-1/submit', { group_keys: ['single-12'], draft_only: true });
    expect(api.post).toHaveBeenCalledTimes(2);
    const list = screen.getByRole('region', { name: 'Schedule list' });
    const draftResult = within(list).getByRole('row', { name: /SCI102/ });
    expect(within(draftResult).getByText('Lab 2')).toBeTruthy();
    expect(within(draftResult).getByText('Room assigned')).toBeTruthy();
    expect(within(draftResult).queryByText(/temporarily online/i)).toBeNull();
    const submittedResult = within(list).getByRole('row', { name: /SCI101/ });
    expect(within(submittedResult).queryByText('Revision required')).toBeNull();
    const roomAndTime = within(submittedResult).getByRole('cell', { name: /Online \(temporary, Lab 1 unavailable\)/ });
    const proposedPlacement = within(roomAndTime).getByRole('group', { name: 'Proposed room and time' });
    expect(proposedPlacement.classList.contains('transfer-replacement')).toBe(true);
    expect(within(proposedPlacement).getByText('Lab 2')).toBeTruthy();
    expect(within(proposedPlacement).getByText('Monday 8:00 AM–9:00 AM')).toBeTruthy();
    expect(within(within(list).getByRole('row', { name: /SCI103/ })).getByText('Revision required')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'View Transfer Details' })).toBeTruthy();

    const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Submit for approval' });
    await waitFor(() => expect(submit.disabled).toBe(false));
    fireEvent.click(submit);
    vi.mocked(api.post).mockImplementationOnce(async () => {
      vi.mocked(api.get).mockResolvedValue({ data: { ...initialData, schedules: [waiting, resolved, blocked], transfers: [waitingTransfer] } });
      return { data: { message: 'Pending Dean Approval.', applied: false } };
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit request' }));
    await within(submittedResult).findByText('Pending Dean Approval');
    expect(within(within(roomAndTime).getByRole('group', { name: 'Proposed room and time' })).getByText('Lab 2')).toBeTruthy();
    expect(api.post).toHaveBeenLastCalledWith('/room-recovery/plans/remaining/submit', { group_keys: ['single-11'] });

    vi.mocked(api.get).mockResolvedValue({ data: { ...initialData,
      schedules: [{ ...resolved, id: submitted.id, course: submitted.course, day: submitted.day }, resolved, blocked],
      transfers: [{ ...waitingTransfer, status: 'approved' }],
    } });
    fireEvent(window, new CustomEvent('wicars:live-update', { detail: { topics: ['approvals', 'schedules'] } }));
    expect(await within(submittedResult).findByText('Room assigned')).toBeTruthy();
    expect(within(submittedResult).getByText('Lab 2')).toBeTruthy();
  });

  it('submits only after confirmation and disables duplicate confirmation clicks', async () => {
    const page = panel();
    fireEvent.click(await screen.findByText('Find suitable rooms'));
    fireEvent.click(await screen.findByRole('button', { name: 'Submit for approval' }));
    vi.mocked(api.post).mockResolvedValueOnce({ data: { message: 'Pending Dean Approval.', applied: false } });
    const submit = screen.getByRole('button', { name: 'Submit request' });
    fireEvent.click(submit); fireEvent.click(submit);
    expect(await screen.findByText('Pending Dean Approval.')).toBeTruthy();
    expect(api.post).toHaveBeenCalledTimes(2); // Preview and one submission.
    expect(api.post).toHaveBeenLastCalledWith('/room-recovery/plans/plan-1/submit', { group_keys: ['single-11'] });
    page.unmount();
    panel();
    await screen.findByRole('checkbox', { name: /^Select SCI101/ });
    expect(screen.queryByRole('button', { name: 'Submit for approval' })).toBeNull();
  });

  it('reuses the just-loaded list when opening the Reassign Room Schedule modal', async () => {
    vi.spyOn(liveSocket, 'isLiveConnected').mockReturnValue(true);
    render(<MemoryRouter><ToolbarWithTransfers /></MemoryRouter>);
    await screen.findByRole('status', { name: 'Pending room schedule reassignments' });
    const calls = vi.mocked(api.get).mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Reassign Room Schedule' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reassign Room Schedule' });
    expect(await within(dialog).findByText('SCI101')).toBeTruthy();
    expect(api.get).toHaveBeenCalledTimes(calls);
  });

  it('updates the pending badge on source changes and hides it at zero', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, pending_count: 2 } });
    render(<MemoryRouter><ToolbarWithTransfers /></MemoryRouter>);
    const button = screen.getByRole('button', { name: 'Reassign Room Schedule' });
    const badge = () => within(button).queryByRole('status', { name: 'Pending room schedule reassignments' });
    await waitFor(() => expect(badge()?.textContent).toBe('2 pending room schedule reassignments'));
    for (const [count, topic] of [[3, 'rooms'], [1, 'approvals'], [0, 'schedules']] as const) {
      vi.mocked(api.get).mockResolvedValue({ data: { ...data, pending_count: count } });
      fireEvent(window, new CustomEvent('wicars:live-update', { detail: { topics: [topic] } }));
      await waitFor(() => count > 0 ? expect(badge()?.textContent).toBe(`${count} pending room schedule reassignments`) : expect(badge()).toBeNull());
    }
  });

  it('revalidates an older prefetched list instead of retaining it indefinitely', async () => {
    vi.spyOn(liveSocket, 'isLiveConnected').mockReturnValue(true);
    let now = 1000;
    const dateNow = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      render(<MemoryRouter><ToolbarWithTransfers /></MemoryRouter>);
      await screen.findByRole('status', { name: 'Pending room schedule reassignments' });
      const calls = vi.mocked(api.get).mock.calls.length;
      now += 11000;
      vi.mocked(api.get).mockResolvedValue({ data: { ...data, cases: [], schedules: [{ ...data.schedules[0], course: 'SCI202' }] } });
      fireEvent.click(screen.getByRole('button', { name: 'Reassign Room Schedule' }));
      expect(await screen.findByText('SCI202')).toBeTruthy();
      expect(api.get).toHaveBeenCalledTimes(calls + 1);
    } finally {
      dateNow.mockRestore();
    }
  });

  it('fetches the current room list on open when live updates are disconnected', async () => {
    vi.spyOn(liveSocket, 'isLiveConnected').mockReturnValue(false);
    render(<MemoryRouter><ToolbarWithTransfers /></MemoryRouter>);
    await screen.findByRole('status', { name: 'Pending room schedule reassignments' });
    const addedRoom = { ...data.rooms[1], id: 3, room_code: 'New department lab' };
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, rooms: [...data.rooms, addedRoom] } });

    fireEvent.click(screen.getByRole('button', { name: 'Reassign Room Schedule' }));
    await openDepartmentRoomPicker();

    expect((screen.getByRole('option', { name: /New department lab/ }) as HTMLOptionElement).disabled).toBe(false);
  });

  it('loads a room just assigned by the VPAA on Transfer and shows its current name in the preview', async () => {
    const room = { ...data.rooms[1], id: 3, room_code: 'New Lab', department_id: null };
    let rooms: RecoveryRoom[] = [...data.rooms, room];
    vi.mocked(api.get).mockImplementation(async url => {
      if (url.startsWith('/room-requests/rooms/')) return { data: { semester: { id: 1 }, occupied: [] } };
      return { data: url.endsWith('/occupancy') ? [] : { ...data, rooms } };
    });
    panel();
    await screen.findByRole('checkbox', { name: /^Select SCI101/ });
    rooms = [...data.rooms, { ...room, department_id: 4 }];

    const picker = await openDepartmentRoomPicker();
    expect((within(picker).getByRole('option', { name: /New Lab/ }) as HTMLOptionElement).disabled).toBe(false);
    fireEvent.change(picker, { target: { value: String(room.id) } });
    vi.mocked(api.post).mockResolvedValueOnce({ data: { ...plan, room_codes: { [room.id]: 'Renamed New Lab' },
      groups: [{ ...plan.groups[0], after: [{ ...row, room_id: room.id, mode: 'on-site' }] }],
    } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview transfer' }));

    const timetable = await screen.findByRole('region', { name: 'Renamed New Lab timetable' });
    expect(await within(timetable).findByRole('group', { name: /Proposed transfer · SCI101 A · Monday 8:00 AM/ })).toBeTruthy();
    expect(within(picker).getByRole('option', { name: /Renamed New Lab/ })).toBeTruthy();
    expect(screen.getByText('Renamed New Lab · Monday 8:00 AM–9:00 AM')).toBeTruthy();
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/room-recovery/preview', {
      schedule_ids: [11], destination_room_ids: [room.id], allow_time_changes: false,
    });
  });

  it.each(['live update', 'polling'])('offers a newly added department room while the picker is open via %s', async refreshMethod => {
    const useLiveUpdates = refreshMethod === 'live update';
    vi.spyOn(liveSocket, 'isLiveConnected').mockReturnValue(useLiveUpdates);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    vi.useFakeTimers();
    try {
      const addedRoom = { ...data.rooms[1], id: 3, room_code: 'New department lab' };
      let roomData = data;
      vi.mocked(api.get).mockImplementation(async url => {
        if (url.startsWith('/room-requests/rooms/')) return { data: { semester: { id: 1 }, occupied: [] } };
        return { data: url.endsWith('/occupancy') ? [] : roomData };
      });
      panel();
      await act(() => vi.advanceTimersByTimeAsync(1));
      fireEvent.click(screen.getByRole('button', { name: 'Transfer' }));
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(screen.queryByRole('option', { name: /New department lab/ })).toBeNull();

      roomData = { ...data, rooms: [...data.rooms, addedRoom] };
      if (useLiveUpdates) fireEvent(window, new CustomEvent('wicars:live-update', { detail: { topics: ['rooms'] } }));
      else await act(() => vi.advanceTimersByTimeAsync(60000));
      await act(() => vi.advanceTimersByTimeAsync(1));

      const picker = screen.getByRole('combobox', { name: 'Department room' });
      expect((within(picker).getByRole('option', { name: /New department lab/ }) as HTMLOptionElement).disabled).toBe(false);
      fireEvent.change(picker, { target: { value: '3' } });
      vi.mocked(api.post).mockResolvedValueOnce({ data: { ...plan, groups: [{ ...plan.groups[0], after: [{ ...row, room_id: 3 }] }] } });
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Preview transfer' })); });

      expect(api.post).toHaveBeenCalledExactlyOnceWith('/room-recovery/preview', {
        schedule_ids: [11], destination_room_ids: [3], allow_time_changes: false,
      });
      expect(screen.getByRole('region', { name: 'New department lab timetable' })).toBeTruthy();
      expect(screen.getByText('New department lab · Monday 8:00 AM–9:00 AM')).toBeTruthy();
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it('keeps the badge while approval is pending and clears it after an approved schedule update', async () => {
    render(<MemoryRouter><ToolbarWithTransfers /></MemoryRouter>);
    await screen.findByRole('status', { name: 'Pending room schedule reassignments' });
    fireEvent.click(screen.getByRole('button', { name: 'Reassign Room Schedule' }));
    const find = await screen.findByRole('button', { name: 'Find suitable rooms' });
    await waitFor(() => expect((find as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(find);
    const confirm = await screen.findByText('Submit for approval');
    vi.mocked(api.post).mockResolvedValueOnce({ data: { message: 'Pending Dean Approval.', applied: false } });
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, transfers: [pendingTransfer], schedules: [{ ...data.schedules[0], pending_transfer_id: 'plan-1' }] } });
    fireEvent.click(confirm);
    fireEvent.click(screen.getByRole('button', { name: 'Submit request' }));
    expect(await screen.findByText('Pending Dean Approval.')).toBeTruthy();
    expect(screen.getByRole('status', { name: 'Pending room schedule reassignments' }).textContent).toContain('1');
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, pending_count: 0, cases: [], schedules: [] } });
    fireEvent(window, new CustomEvent('wicars:live-update', { detail: { topics: ['schedules'] } }));
    await waitFor(() => expect(screen.queryByRole('status', { name: 'Pending room schedule reassignments' })).toBeNull());
  });

  it('replaces the Conflicts toolbar action with Reassign Room Schedule and opens a modal on demand', async () => {
    render(<MemoryRouter><ToolbarWithTransfers /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: 'Conflicts' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    const button = screen.getByRole('button', { name: 'Reassign Room Schedule' });
    button.focus(); fireEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Reassign Room Schedule' });
    expect(await within(dialog).findByText('SCI101')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(button);
  });

  it('opens affected schedules from the toolbar without a duplicate unavailable-room banner', async () => {
    render(<MemoryRouter><ToolbarWithTransfers /></MemoryRouter>);
    await screen.findByRole('status', { name: 'Pending room schedule reassignments' });
    expect(screen.queryByText('Room unavailable: Lab 1')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Review room schedule reassignments' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reassign Room Schedule' }));
    const modal = await screen.findByRole('dialog', { name: 'Reassign Room Schedule' });
    const schedule = await within(modal).findByRole('row', { name: /SCI101/ });
    expect(within(schedule).getByText('Laboratory', { exact: true })).toBeTruthy();
    expect(within(modal).getByText('Room unavailable', { exact: true })).toBeTruthy();
    expect(within(modal).getByText('Monday 8:00 AM–9:00 AM')).toBeTruthy();
  });

  it('shows only schedules needing a room, without the all-schedules checkbox', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, cases: [], schedules: [
      { ...data.schedules[0], room: 'Room TBA', room_status: null, attention_reason: 'Room required' },
      { ...data.schedules[0], id: 12, course: 'HIS101', room: 'Lab 2', room_status: 'available', attention_reason: null, needs_attention: false },
    ] } });
    panel();
    expect(await screen.findByText('Room required', { exact: true })).toBeTruthy();
    expect(screen.queryByText('HIS101')).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Show all on-site schedules' })).toBeNull();
    expect(screen.queryByText('HIS101')).toBeNull();
    expect(screen.getByText('SCI101')).toBeTruthy();
  });

  it('submits for approval without treating the unchanged timetable as transferred', async () => {
    const onTransferred = vi.fn();
    render(<MemoryRouter initialEntries={['/?recovery=2&recovery_semester=1']}><RoomReassignmentPanel onTransferred={onTransferred} /></MemoryRouter>);
    fireEvent.click(await screen.findByText('Find suitable rooms'));
    const confirm = await screen.findByText('Submit for approval');
    vi.mocked(api.post).mockResolvedValueOnce({ data: { message: 'Pending Dean Approval. Existing schedules are unchanged.', applied: false } });
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, schedules: [{ ...data.schedules[0], pending_transfer_id: 'plan-1' }] } });
    fireEvent.click(confirm);
    fireEvent.click(screen.getByRole('button', { name: 'Submit request' }));
    expect(await screen.findByText('Pending Dean Approval. Existing schedules are unchanged.')).toBeTruthy();
    expect(await screen.findByText('Pending Dean Approval', { exact: true })).toBeTruthy();
    const selection = screen.getByRole('checkbox', { name: /^Select SCI101/ }) as HTMLInputElement;
    expect(selection.disabled).toBe(true);
    expect(selection.checked).toBe(false);
    expect(screen.getByText('Lab 1', { exact: true })).toBeTruthy();
    expect(onTransferred).not.toHaveBeenCalled();
    expect(api.post).toHaveBeenLastCalledWith('/room-recovery/plans/plan-1/submit', { group_keys: ['single-11'] });
  });

  it('checks the filtered room type within the server batch limit', async () => {
    const laboratorySchedules = Array.from({ length: 31 }, (_, index) => ({ ...data.schedules[0], id: index + 1 }));
    const lectureSchedule = { ...data.schedules[0], id: 32, course: 'ENG201', meeting_type: 'lecture', required_room_type: 'lecture' };
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, cases: [], schedules: [lectureSchedule, ...laboratorySchedules] } });
    panel();
    expect(await screen.findByText('30 selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Laboratory' }));
    expect(screen.getByText('30 selected')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /Select ENG201/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Find suitable rooms' }));
    await screen.findByText('Submit for approval');
    expect(api.post).toHaveBeenCalledWith('/room-recovery/preview', { schedule_ids: Array.from({ length: 30 }, (_, index) => index + 1), destination_room_ids: [], allow_time_changes: false });
  });

  it('automatically uses the active second semester despite a stale URL or scheduler semester', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, cases: [], semester_id: 2,
      semesters: [...data.semesters, { id: 2, academic_year: '2026-2027', semester: '2nd', is_active: true }],
      schedules: [{ ...data.schedules[0], id: 22, course: 'SCI202' }],
    } });
    render(<MemoryRouter initialEntries={['/?recovery=open&recovery_semester=1&recovery_room=1']}><RoomReassignmentPanel semesterId={1} /></MemoryRouter>);
    const semester = await screen.findByText('Current semester: 2026-2027 · Second Semester');
    expect(semester.closest('header')).toBeTruthy();
    expect(screen.getByText('SCI202')).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(api.get).toHaveBeenCalledWith('/room-recovery', expect.objectContaining({ params: { semester_id: undefined, include_schedules: 1 } }));
    fireEvent.click(screen.getByText('Find suitable rooms'));
    await screen.findByText('Submit for approval');
    expect(api.post).toHaveBeenCalledWith('/room-recovery/preview', { schedule_ids: [22], destination_room_ids: [], allow_time_changes: false });
  });

  it('opens a linked transfer in its verified historical semester', async () => {
    vi.mocked(api.get).mockImplementation(async (url, options) => {
      if (url === '/room-recovery/transfers') return { data: { transfers: [pendingTransfer] } };
      const historical = (options?.params as { semester_id?: number } | undefined)?.semester_id === 1;
      return { data: { ...data, cases: [], semester_id: historical ? 1 : 2,
        semesters: [{ ...data.semesters[0], is_active: false }, { id: 2, academic_year: '2026-2027', semester: '2nd', is_active: true }],
        transfers: historical ? [pendingTransfer] : [], schedules: historical ? [{ ...data.schedules[0], pending_transfer_id: 'plan-1' }] : [] } };
    });
    const Workspace = () => {
      const [, setParams] = useSearchParams();
      return <><button onClick={() => setParams({ recovery: 'open' })}>Open current workspace</button><RoomReassignmentPanel /></>;
    };
    render(<MemoryRouter initialEntries={['/?recovery=open&room_transfer=plan-1']}><Workspace /></MemoryRouter>);
    expect(await screen.findByText('Incident semester: 2026-2027 · First Semester')).toBeTruthy();
    const details = await screen.findByRole('dialog', { name: 'Submitted room schedule reassignments' });
    expect(within(details).getByRole('table', { name: 'Submitted room schedule reassignment schedules' })).toBeTruthy();
    fireEvent.click(within(details).getByRole('button', { name: 'Close modal' }));
    expect(await screen.findByText(/Current semester:.*Second Semester/)).toBeTruthy();
    expect(screen.queryByText('SCI101')).toBeNull();
    expect(api.get).toHaveBeenCalledWith('/room-recovery/transfers', expect.objectContaining({ params: { plan_id: 'plan-1' } }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Reassign Room Schedule' })).getByRole('button', { name: 'Close modal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open current workspace' }));
    expect(await screen.findByText(/Current semester:.*Second Semester/)).toBeTruthy();
    expect(screen.queryByText('SCI101')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'View history' }));
    const history = screen.getByRole('dialog', { name: 'Room Reassignment History' });
    await within(history).findByRole('option', { name: '1st Semester, AY 2026-2027' });
    fireEvent.change(within(history).getByRole('combobox', { name: 'Academic period' }), { target: { value: '1' } });
    const historyCard = (await within(history).findByRole('article', { name: 'Science room reassignment request' }));
    expect(within(historyCard).getByText('Pending Dean Approval')).toBeTruthy();
    expect(within(historyCard).getByText('Science')).toBeTruthy();
    expect(within(history).queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('opens submitted requests in a separate read-only modal and returns focus to View Details', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, transfers: [pendingTransfer, { ...pendingTransfer, id: 'plan-2' }] } });
    panel();
    const view = await screen.findByRole('button', { name: 'View Details' });
    expect(screen.getByRole('status', { name: 'Pending room schedule reassignment requests' }).textContent).toBe('Pending Dean Approval: 2');
    expect(document.querySelector('details')).toBeNull();
    view.focus(); fireEvent.click(view);
    const details = screen.getByRole('dialog', { name: 'Submitted room schedule reassignments' });
    expect(within(details).getByRole('table', { name: 'Submitted room schedule reassignment schedules' })).toBeTruthy();
    expect(within(details).queryByRole('button', { name: /Approve|Reject/ })).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
    const parent = document.querySelector('.room-transfer-modal')!;
    expect(parent.getAttribute('aria-hidden')).toBe('true');
    expect(parent.hasAttribute('inert')).toBe(true);
    const controls = details.querySelectorAll<HTMLElement>('button:not(:disabled), select, [tabindex="0"]');
    await waitFor(() => expect(document.activeElement).toBe(controls[0]));
    controls[controls.length - 1].focus(); fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(controls[0]);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Submitted room schedule reassignments' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Reassign Room Schedule' })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(view));
  });

  it('paginates submitted schedules without changing the room schedule reassignment selection or proposal', async () => {
    const transfer = { ...pendingTransfer, changes: Array.from({ length: 23 }, (_, i) => ({ ...pendingTransfer.changes[0], schedule_id: i + 1, course: `SCI${i + 1}` })) };
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, transfers: [transfer] } });
    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Find suitable rooms' }));
    await screen.findByRole('button', { name: 'Submit for approval' });
    const calls = vi.mocked(api.get).mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'View Details' }));
    const details = screen.getByRole('dialog', { name: 'Submitted room schedule reassignments' });
    const table = within(details).getByRole('table', { name: 'Submitted room schedule reassignment schedules' });
    expect(within(table).getAllByRole('row')).toHaveLength(11);
    expect(within(table).getByText('SCI1 · A')).toBeTruthy();
    expect(within(table).getAllByText('Lab 1')).toHaveLength(10);
    expect(within(table).getAllByText('Lab 2')).toHaveLength(10);
    fireEvent.click(within(details).getByRole('button', { name: 'Next page' }));
    expect(await within(table).findByText('SCI11 · A')).toBeTruthy();
    fireEvent.change(within(details).getByRole('combobox', { name: 'Rows per page' }), { target: { value: '25' } });
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(24));
    fireEvent.change(within(details).getByRole('combobox', { name: 'Submitted transfer approval status' }), { target: { value: 'approved' } });
    expect(await within(table).findByText('No submitted schedules with this status.')).toBeTruthy();
    fireEvent.click(within(details).getByRole('button', { name: 'Close modal' }));
    expect(screen.getByRole('button', { name: 'Submit for approval' })).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: /^Select SCI101/ }) as HTMLInputElement).checked).toBe(true);
    expect(api.get).toHaveBeenCalledTimes(calls);
    expect(api.post).toHaveBeenCalledTimes(1); // The original preview only.
  });

  it('updates a submitted request status while its monitoring modal stays open', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, transfers: [pendingTransfer] } });
    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'View Details' }));
    const details = screen.getByRole('dialog', { name: 'Submitted room schedule reassignments' });
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, transfers: [{ ...pendingTransfer, status: 'approved', dean_only: true }] } });
    fireEvent(window, new CustomEvent('wicars:live-update', { detail: { topics: ['approvals'] } }));
    const table = within(details).getByRole('table', { name: 'Submitted room schedule reassignment schedules' });
    expect((await within(table).findAllByText('Approved', { selector: 'span' })).length).toBeGreaterThan(0);
    expect(screen.getByRole('dialog', { name: 'Submitted room schedule reassignments' })).toBe(details);
    expect(api.post).not.toHaveBeenCalled();
  });

  it('keeps the parent usable when a submitted-request refresh fails and reopens details after retry', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, transfers: [pendingTransfer] } });
    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'View Details' }));
    vi.mocked(api.get).mockRejectedValue(new Error('Connection interrupted'));
    fireEvent(window, new CustomEvent('wicars:live-update', { detail: { topics: ['approvals'] } }));
    const retry = await screen.findByRole('button', { name: 'Refresh' });
    const parent = screen.getByRole('dialog', { name: 'Reassign Room Schedule' });
    expect(parent.hasAttribute('inert')).toBe(false);
    expect(within(parent).getByText('Semester details unavailable')).toBeTruthy();
    expect(within(parent).getByRole('button', { name: 'Close modal' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Submitted room schedule reassignments' })).toBeNull();
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, transfers: [pendingTransfer] } });
    fireEvent.click(retry);
    expect(await screen.findByRole('dialog', { name: 'Submitted room schedule reassignments' })).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('automatically resolves an older incident semester and labels it without a selector', async () => {
    vi.mocked(api.get).mockImplementation(async (_url, options) => {
      const semester = Number((options?.params as { semester_id?: number } | undefined)?.semester_id) || 2;
      return { data: { ...data, cases: semester === 1 ? data.cases : [], semester_id: semester, pending_count: semester === 2 ? 9 : 1,
        semesters: [{ ...data.semesters[0], is_active: 0 }, { id: 2, academic_year: '2026-2027', semester: '2nd', is_active: 1 }],
        schedules: [{ ...data.schedules[0], id: semester === 1 ? 11 : 22, course: semester === 1 ? 'SCI101' : 'SCI202' }],
      } };
    });
    const countChanged = vi.fn();
    render(<MemoryRouter initialEntries={['/?recovery=2&recovery_semester=1']}><RoomReassignmentPanel onPendingCountChange={countChanged} /></MemoryRouter>);
    expect(await screen.findByText('SCI101')).toBeTruthy();
    expect(screen.getByText('Incident semester: 2026-2027 · First Semester').closest('header')).toBeTruthy();
    expect(screen.queryByText('SCI202')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    await waitFor(() => expect(countChanged).toHaveBeenLastCalledWith(9));
  });

  it('keeps the table in the schedules pane and finder and confirmation in the review pane', async () => {
    panel();
    const schedules = await screen.findByRole('region', { name: 'Schedules' });
    const review = screen.getByRole('region', { name: 'Review proposed room schedule reassignments' });
    const card = within(review).getByRole('article', { name: 'Proposed room schedule reassignments' });
    const actions = within(review).getByRole('group', { name: 'Room schedule reassignment actions' });
    expect(within(schedules).getByRole('table')).toBeTruthy();
    expect(within(schedules).queryByRole('button', { name: 'Find suitable rooms' })).toBeNull();
    expect(within(card).queryByRole('button', { name: 'Find suitable rooms' })).toBeNull();
    fireEvent.click(within(actions).getByRole('button', { name: 'Find suitable rooms' }));
    expect(await within(review).findByText('Lab 2 · Monday 8:00 AM–9:00 AM')).toBeTruthy();
    expect(within(actions).getByRole('button', { name: 'Submit for approval' })).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Submit for approval' })).toBeNull();
  });

  it('shows an empty state and disables the finder when no active semester exists', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, semester_id: 0, cases: [], schedules: [] } });
    panel();
    expect(await screen.findByText('No active semester configured')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Find suitable rooms' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('labels suitable rooms and requires an explicit replacement selection before confirmation', async () => {
    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Find suitable rooms' }));
    const confirm = await screen.findByRole('button', { name: 'Submit for approval' });
    expect(screen.getByText('Available for this schedule')).toBeTruthy();
    expect(screen.getByText('Laboratory · Capacity not recorded')).toBeTruthy();
    expect(api.post).toHaveBeenCalledTimes(1);
    const proposal = screen.getByRole('checkbox', { name: 'Transfer SCI101 A' });
    fireEvent.click(proposal);
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Not selected')).toBeTruthy();
    expect(screen.getByText('0 of 1 classes selected for transfer')).toBeTruthy();
    fireEvent.click(proposal);
    vi.mocked(api.post).mockResolvedValueOnce({ data: { message: 'Transfers saved.' } });
    fireEvent.click(confirm);
    fireEvent.click(screen.getByRole('button', { name: 'Submit request' }));
    await screen.findByText('Transfers saved.');
    expect(api.post).toHaveBeenLastCalledWith('/room-recovery/plans/plan-1/submit', { group_keys: ['single-11'] });
  });

  it('keeps a search through a live inventory update and shows each newly matched room once', async () => {
    const renamed = { ...data.rooms[1], room_code: 'Renamed Lab 2' };
    const added = { ...data.rooms[1], id: 3, room_code: 'New VPAA Lab' };
    const found = { ...plan, room_codes: { 2: renamed.room_code }, room_matches: [renamed, added, added] };
    let resolvePreview!: (value: { data: typeof found }) => void;
    let resolveInventory!: (value: { data: typeof data }) => void;
    vi.mocked(api.post).mockImplementationOnce(() => new Promise(resolve => { resolvePreview = resolve; }));
    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Find suitable rooms' }));
    const requestsBeforeUpdate = vi.mocked(api.get).mock.calls.length;
    vi.mocked(api.get).mockImplementationOnce(() => new Promise(resolve => { resolveInventory = resolve; }));
    fireEvent(window, new CustomEvent('wicars:live-update', { detail: { topics: ['rooms', 'departments', 'schedules'] } }));

    await act(async () => { resolvePreview({ data: found }); });
    const alternatives = screen.getByRole('list', { name: 'Other suitable rooms' });
    expect(within(alternatives).getAllByRole('listitem').map(room => room.textContent)).toEqual(['New VPAA Lab']);
    const schedules = screen.getByRole('region', { name: 'Schedule list' });
    const proposal = within(schedules).getByRole('group', { name: 'Proposed room and time' });
    expect(within(proposal).getByText('Renamed Lab 2')).toBeTruthy();

    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(requestsBeforeUpdate + 1));
    await act(async () => {
      resolveInventory({ data: { ...data, rooms: [data.rooms[0], renamed, { ...added, room_code: 'Updated VPAA Lab' }] } });
    });
    expect(within(alternatives).getAllByRole('listitem').map(room => room.textContent)).toEqual(['Updated VPAA Lab']);
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('keeps keyboard focus within the modal including its scrollable panes', async () => {
    panel();
    const schedules = await screen.findByRole('region', { name: 'Schedule list' });
    const suggestions = screen.getByRole('region', { name: 'Room suggestions' });
    expect(schedules.tabIndex).toBe(0);
    const close = screen.getByRole('button', { name: 'Close modal' });
    suggestions.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(suggestions);
  });

  it('links an alert to the exact case and semester', async () => {
    render(<MemoryRouter><RoomRecoveryAlerts /></MemoryRouter>);
    const link = await screen.findByText('Review affected schedules');
    expect(link.getAttribute('href')).toBe('/secretary/facilities?recovery=2&recovery_semester=1');
    expect(screen.getByText(/Lab 1: 1 meeting/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Room and Laboratory Alerts' })).toBeNull();
  });

  it('hides the alert banner until issues need attention and hides it again when resolved', async () => {
    const resolved = { ...data, cases: [], pending_count: 0, schedules: [], new_rooms: [data.rooms[1]] };
    vi.mocked(api.get).mockResolvedValue({ data: resolved });
    render(<MemoryRouter><RoomRecoveryAlerts /></MemoryRouter>);
    const banner = () => screen.queryByRole('region', { name: 'Room and Laboratory Alerts' });
    expect(banner()).toBeNull();
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    expect(banner()).toBeNull();
    expect(screen.queryByText(/Recently added rooms/)).toBeNull();
    vi.mocked(api.get).mockResolvedValue({ data });
    fireEvent(window, new CustomEvent('wicars:live-update', { detail: { topics: ['rooms'] } }));
    expect(await screen.findByRole('region', { name: 'Room and Laboratory Alerts' })).toBeTruthy();
    vi.mocked(api.get).mockResolvedValue({ data: resolved });
    fireEvent(window, new CustomEvent('wicars:live-update', { detail: { topics: ['schedules'] } }));
    await waitFor(() => expect(banner()).toBeNull());
  });

  it('shows pending room schedule reassignments even without a closure incident', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, cases: [], pending_count: 2, schedules: [] } });
    render(<MemoryRouter><RoomRecoveryAlerts /></MemoryRouter>);
    expect(await screen.findByText(/2 meeting\(s\) need attention/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Review room schedule reassignments' }).getAttribute('href'))
      .toBe('/secretary/facilities?recovery=open&recovery_semester=1');
    expect(screen.queryByText('No unresolved room recovery alerts.')).toBeNull();
  });

  it('preselects affected classes and searches only at their scheduled day and time', async () => {
    panel();
    const find = await screen.findByText('Find suitable rooms');
    expect((screen.getByRole('checkbox', { name: /Select SCI101/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole('checkbox', { name: 'Allow day and time changes' })).toBeNull();
    fireEvent.click(find);
    await screen.findByText('Submit for approval');
    expect(api.post).toHaveBeenCalledWith('/room-recovery/preview', { schedule_ids: [11], destination_room_ids: [], allow_time_changes: false });
  });

  it('highlights selected schedules and the checked transfer proposal in the chosen room timetable', async () => {
    const roomData = { ...data, rooms: [
      ...data.rooms,
      { ...data.rooms[1], id: 3, room_code: 'Lab 3' },
      { ...data.rooms[1], id: 4, room_code: 'Borrowed lab', department_id: 5 },
      { ...data.rooms[1], id: 5, room_code: 'Unassigned lab', department_id: null },
      { ...data.rooms[1], id: 6, room_code: 'Lab 6' },
      { ...data.rooms[1], id: 7, room_code: 'Room 7', room_type: 'lecture' },
    ] };
    let labSixAttempts = 0;
    vi.mocked(api.get).mockImplementation(async url => {
      if (url.startsWith('/room-requests/rooms/')) {
        return { data: { semester: { id: 1 }, occupied: [{
          kind: 'grant', day: 'Wednesday', start_time: '09:00', end_time: '10:00', label: 'Lent to CCS',
        }] } };
      }
      if (!url.startsWith('/room-recovery/rooms/')) return { data: roomData };
      if (url === '/room-recovery/rooms/6/occupancy') {
        if (labSixAttempts++ === 0) throw new Error('Failed to load');
        return { data: [] };
      }
      return { data: [{
        id: 21, day: 'Tuesday', start_time: '10:00', end_time: '11:00', label: 'SCI201 B',
      }] };
    });
    const linkedMeeting = { ...row, id: 21, room_id: 3, day: 'Tuesday', start_time: '10:00', end_time: '11:00' };
    vi.mocked(api.post).mockResolvedValueOnce({ data: { ...plan,
      groups: [{ ...plan.groups[0], before: [row, linkedMeeting], after: [{ ...row, room_id: 3 }, linkedMeeting] }],
    } });
    panel();

    const picker = await openDepartmentRoomPicker();
    expect(within(picker).getAllByRole('option').map(option => option.textContent)).toEqual([
      'Select a room', 'Lab 2 · Laboratory', 'Lab 3 · Laboratory', 'Lab 6 · Laboratory',
      'Room 7 · Lecture room',
    ]);
    expect((within(picker).getByRole('option', { name: /Room 7/ }) as HTMLOptionElement).disabled).toBe(true);
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.change(picker, { target: { value: '3' } });
    expect(screen.getByRole('alert').textContent).toBe('Lab 3 is for laboratory classes only.');
    expect(screen.queryByRole('region', { name: 'Schedule list' })).toBeNull();
    const timetable = screen.getByRole('region', { name: 'Lab 3 timetable' });
    expect(await within(timetable).findByText('SCI201 B')).toBeTruthy();
    expect(await within(timetable).findByText('Lent to CCS')).toBeTruthy();
    expect(within(timetable).getByRole('group', { name: /Selected for transfer · SCI101 A · Monday 8:00 AM–9:00 AM/ })).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/room-recovery/rooms/3/occupancy', expect.objectContaining({ params: { semester_id: 1 } }));
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.change(picker, { target: { value: '6' } });
    expect(screen.getByRole('alert').textContent).toBe('Lab 6 is for laboratory classes only.');
    const nextTimetable = screen.getByRole('region', { name: 'Lab 6 timetable' });
    expect(within(nextTimetable).queryByText('SCI201 B')).toBeNull();
    fireEvent.click(await within(nextTimetable).findByRole('button', { name: 'Retry timetable' }));
    expect(await within(nextTimetable).findByText('Lent to CCS')).toBeTruthy();
    expect(within(nextTimetable).queryByText('SCI201 B')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Back to schedules' }));
    const scheduleList = screen.getByRole('region', { name: 'Schedule list' });
    expect((within(scheduleList).getByRole('checkbox', { name: /Select SCI101/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.change(picker, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview transfer' }));

    expect(await screen.findByRole('button', { name: 'Submit for approval' })).toBeTruthy();
    const proposedTimetable = screen.getByRole('region', { name: 'Lab 3 timetable' });
    const proposal = await within(proposedTimetable).findByRole('group', { name: /Proposed transfer · SCI101 A · Monday 8:00 AM–9:00 AM/ });
    expect(proposal.classList.contains('ring-2')).toBe(true);
    expect(within(proposedTimetable).getAllByRole('group', { name: /^Proposed transfer/ })).toHaveLength(1);
    expect(screen.getByText('Lab 3 · Monday 8:00 AM–9:00 AM')).toBeTruthy();
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/room-recovery/preview', {
      schedule_ids: [11], destination_room_ids: [3], allow_time_changes: false,
    });
    const transfer = screen.getByRole('checkbox', { name: /Transfer SCI101 A/ });
    fireEvent.click(transfer);
    expect(within(proposedTimetable).queryByRole('group', { name: /^Proposed transfer/ })).toBeNull();
    fireEvent.click(transfer);
    expect(within(proposedTimetable).getByRole('group', { name: /^Proposed transfer/ })).toBeTruthy();
  });

  it('explains when the selected department has no available rooms to transfer to', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, rooms: [data.rooms[0]] } });
    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Transfer' }));
    expect(await screen.findByText('No available rooms are assigned to the selected department.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Preview transfer' })).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
  });

  it.each([false, true])('enforces the required room type for lecture selections (mixed=%s)', async mixed => {
    const second = { ...data.schedules[0], id: 12, course: 'SCI102', day: 'Tuesday' };
    const roomData = {
      ...data,
      cases: [{ ...data.cases[0], schedule_ids: mixed ? [11, 12] : [11] }],
      rooms: [...data.rooms, { ...data.rooms[1], id: 3, room_type: 'lecture', room_code: 'Room 3' }],
      schedules: [
        { ...data.schedules[0], required_room_type: 'lecture' },
        ...(mixed ? [second] : []),
      ],
    };
    vi.mocked(api.get).mockImplementation(async url => {
      if (url.startsWith('/room-requests/rooms/')) return { data: { semester: { id: 1 }, occupied: [] } };
      return { data: url.startsWith('/room-recovery/rooms/') ? [] : roomData };
    });
    panel();

    const picker = await openDepartmentRoomPicker();
    expect((within(picker).getByRole('option', { name: /Lab 2/ }) as HTMLOptionElement).disabled).toBe(true);
    expect((within(picker).getByRole('option', { name: /Room 3/ }) as HTMLOptionElement).disabled).toBe(mixed);
    expect((screen.getByRole('button', { name: 'Preview transfer' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(picker, { target: { value: '2' } });
    expect(screen.queryByRole('region', { name: 'Lab 2 timetable' })).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
    if (mixed) {
      expect(screen.getByText(/No room matches all selected schedules/)).toBeTruthy();
    } else {
      fireEvent.change(picker, { target: { value: '3' } });
      const timetable = screen.getByRole('region', { name: 'Room 3 timetable' });
      expect(await within(timetable).findByText('Selected for transfer')).toBeTruthy();
      expect((screen.getByRole('button', { name: 'Preview transfer' }) as HTMLButtonElement).disabled).toBe(false);
    }
  });

  it('alerts for overlapping bookings, including masked bookings, and keeps the conflict visible after preview', async () => {
    const roomData = {
      ...data,
      cases: [{ ...data.cases[0], schedule_ids: [11, 12] }],
      schedules: [...data.schedules, { ...data.schedules[0], id: 12, course: 'SCI102', start_time: '08:55' }],
    };
    vi.mocked(api.get).mockImplementation(async url => {
      if (url.startsWith('/room-requests/rooms/')) return { data: { semester: { id: 1 }, occupied: [{
        kind: 'grant', day: 'Monday', start_time: '08:40', end_time: '09:15', label: 'Lent to CCS',
      }] } };
      if (!url.startsWith('/room-recovery/rooms/')) return { data: roomData };
      return { data: [
        { id: 21, day: 'Monday', start_time: '08:20', end_time: '08:45', label: 'SCI201 B' },
        { id: 22, day: 'Monday', start_time: '07:00', end_time: '08:00', label: 'SCI202 B' },
        { id: null, day: 'Monday', start_time: '08:30', end_time: '09:20', label: 'Occupied' },
      ] };
    });
    const reason = 'These meetings could not be transferred together without a scheduling conflict.';
    vi.mocked(api.post).mockResolvedValueOnce({ data: { ...plan, groups: [], unresolved: [
      { schedule_ids: [11, 12], reason_code: 'batch_conflict', reason },
    ] } });
    panel();

    fireEvent.change(await openDepartmentRoomPicker(), { target: { value: '2' } });
    const timetable = screen.getByRole('region', { name: 'Lab 2 timetable' });
    const alert = await within(timetable).findByRole('alert');
    expect(within(alert).getByText('Transfer conflict')).toBeTruthy();
    expect(await within(alert).findByText(/SCI101 A .* overlaps .*SCI201 B/)).toBeTruthy();
    expect(within(alert).getByText(/SCI101 A .* overlaps .*Occupied/)).toBeTruthy();
    expect(await within(alert).findByText(/SCI101 A .* overlaps .*Lent to CCS/)).toBeTruthy();
    expect(within(alert).getByText(/SCI101 A .* overlaps .*SCI102 A \(transfer\)/)).toBeTruthy();
    expect(alert.textContent).not.toContain('SCI202');
    const block = within(timetable).getByRole('group', { name: /^Transfer conflict · SCI101 A/ });
    expect(block.classList.contains('bg-rose-50')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Preview transfer' }));
    expect(await within(timetable).findByText(reason)).toBeTruthy();
    expect(within(timetable).getByText(/SCI101 A .* overlaps .*SCI201 B/)).toBeTruthy();
    expect(within(timetable).getByText(/SCI101 A .* overlaps .*Occupied/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Submit for approval' })).toBeNull();
  });

  it('removes a stale plan and explains the failure', async () => {
    panel(); fireEvent.click(await screen.findByText('Find suitable rooms'));
    const apply = await screen.findByText('Submit for approval');
    vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 409, data: { message: 'Availability changed. Refresh recommendations.' } } });
    fireEvent.click(apply);
    fireEvent.click(screen.getByRole('button', { name: 'Submit request' }));
    await screen.findByText(/Availability changed/);
    expect(screen.queryByText('Submit for approval')).toBeNull();
  });

  it('does not ask for fewer classes when every selected transfer has a verified result', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { ...plan, search_limit_reached: true } });
    panel();
    fireEvent.click(await screen.findByText('Find suitable rooms'));
    await screen.findByText('Submit for approval');
    expect(screen.queryByText('Search limit reached. Try fewer classes.')).toBeNull();
  });

  it('shows compact summary in workspace and linked meeting times instead of database IDs inside Unsuccessful Room Transfers modal', async () => {
    const reason = 'An affected meeting requires the existing revision workflow before reassignment.';
    vi.mocked(api.post).mockResolvedValue({ data: { ...plan, groups: [],
      meetings: [
        { ...data.schedules[0], mode: 'on-site' },
        { ...data.schedules[0], id: 15434, day: 'Wednesday', start_time: '17:30:00', end_time: '19:30:00', mode: 'online', room: 'Online' },
      ],
      unresolved: [{ schedule_ids: [11, 15434], reason, reason_code: 'revision_required' }],
    } });
    panel();
    fireEvent.click(await screen.findByText('Find suitable rooms'));

    const review = screen.getByRole('region', { name: 'Review proposed room schedule reassignments' });
    const summaryCard = await screen.findByLabelText('Unsuccessful room transfers');
    expect(within(summaryCard).getByText('Transfer Summary')).toBeTruthy();
    expect(within(summaryCard).getByText('No transfers ready')).toBeTruthy();
    expect(within(summaryCard).queryByRole('button', { name: 'View Transfer Details' })).toBeNull();
    expect(screen.queryByText(reason)).toBeNull();
    expect(screen.queryByText('Submit for approval')).toBeNull();

    fireEvent.click(within(review).getByRole('button', { name: 'View Transfer Details' }));
    const detailsDialog = await screen.findByRole('dialog', { name: 'Unsuccessful Room Transfers' });
    expect(within(detailsDialog).getByText('SCI101')).toBeTruthy();
    expect(within(detailsDialog).getByText('A')).toBeTruthy();
    expect(within(detailsDialog).getAllByText('Monday 8:00 AM–9:00 AM').length).toBeGreaterThanOrEqual(2);
    expect(within(detailsDialog).getByText('Wednesday 5:30 PM–7:30 PM')).toBeTruthy();
    expect(within(detailsDialog).getAllByText('Lab 1').length).toBeGreaterThanOrEqual(2);
    expect(within(detailsDialog).getByText('Online')).toBeTruthy();
    expect(within(detailsDialog).getByText(reason)).toBeTruthy();
    expect(within(detailsDialog).queryByText(/15434/)).toBeNull();
  });

  it('finds a replacement room during faculty assignment and labels unchanged online partners', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, schedules: [{ ...data.schedules[0], status: 'faculty_assignment', revision_required: false }] } });
    const online = { ...row, id: 15434, day: 'Wednesday', room_id: null };
    vi.mocked(api.post).mockResolvedValue({ data: { ...plan,
      // Matching uses IDs even when the before rows arrive in a different order.
      groups: [{ ...plan.groups[0], before: [online, row], after: [{ ...row, room_id: 2 }, online] }],
      meetings: [{ ...data.schedules[0], id: 15434, day: 'Wednesday', mode: 'online', room: 'Online' }],
    } });
    panel();
    const find = await screen.findByRole('button', { name: 'Find suitable rooms' });
    expect(screen.queryByText('Room only · same day and time')).toBeNull();
    expect(screen.queryByText('Revision required')).toBeNull();
    fireEvent.click(find);
    expect(await screen.findByText('Day and time unchanged')).toBeTruthy();
    expect(screen.getByText('Current: Lab 1 · Monday 8:00 AM–9:00 AM')).toBeTruthy();
    expect(screen.getByText('Lab 2 · Monday 8:00 AM–9:00 AM')).toBeTruthy();
    expect(screen.getByText('Online · Wednesday 8:00 AM–9:00 AM · Unchanged linked meeting')).toBeTruthy();
    expect(screen.queryByText(/15434/)).toBeNull();
  });

  it('labels classes moved online by a room closure and proposes the replacement room, not Online', async () => {
    const temporary = { ...data.schedules[0], room: 'Online (temporary, Lab 1 unavailable)', mode: 'online', temporarily_online: true,
      original_room: 'Lab 1', attention_reason: 'Temporarily online: room unavailable' };
    vi.mocked(api.get).mockResolvedValue({ data: { ...data, rooms: [data.rooms[0]], schedules: [temporary] } });
    const before = { ...row, room_id: null, mode: 'online' };
    vi.mocked(api.post).mockResolvedValue({ data: { ...plan, room_codes: { 2: 'Lab 2' },
      groups: [{ key: 'single-11', before: [before], after: [{ ...before, room_id: 2, mode: 'on-site' }] }],
      meetings: [{ id: 11, course: 'SCI101', section: 'A', room: temporary.room, day: 'Monday', start_time: '08:00', end_time: '09:00', mode: 'online', temporarily_online: true }] } });
    panel();
    expect(await screen.findByText('Temporarily online: room unavailable')).toBeTruthy();
    expect(screen.getByText('Meets online until a replacement room is assigned')).toBeTruthy();
    fireEvent.click(screen.getByText('Find suitable rooms'));
    expect(await screen.findByText(/Current: Online \(temporary, Lab 1 unavailable\)/)).toBeTruthy();
    const proposal = within(screen.getByRole('region', { name: 'Schedule list' })).getByRole('group', { name: 'Proposed room and time' });
    expect(within(proposal).getByText('Lab 2')).toBeTruthy();
    expect(screen.getByText('Lab 2 · Monday 8:00 AM–9:00 AM')).toBeTruthy();
    expect(screen.getByText('Returns to face-to-face after final approval')).toBeTruthy();
  });

  it('does not show a failed alert request as an empty recovery queue', async () => {
    vi.mocked(api.get).mockRejectedValueOnce(new Error('Offline'));
    render(<MemoryRouter><RoomRecoveryAlerts /></MemoryRouter>);
    await screen.findByRole('alert');
    expect(screen.queryByRole('region', { name: 'Room and Laboratory Alerts' })).toBeNull();
    expect(screen.queryByText('No unresolved room recovery alerts.')).toBeNull();
    fireEvent.click(screen.getByText('Retry'));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(await screen.findByText('Review affected schedules')).toBeTruthy();
  });

  it('filters and checks eligible schedules for each checked room type', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        ...data,
        cases: [],
        schedules: [
          { ...data.schedules[0], required_room_type: null },
          { ...data.schedules[0], id: 12, course: 'ENG201', section: 'B', room: 'Room 101', day: 'Tuesday', required_room_type: 'lecture' },
          { ...data.schedules[0], id: 13, course: 'MATH105', section: 'C', room: 'Room 102', day: 'Wednesday', pending_transfer_id: 'plan-pending', pending_transfer_status: 'pending_dean' },
          { ...data.schedules[0], id: 14, course: 'FLD101', mode: 'field', required_room_type: 'field' },
          { ...data.schedules[0], id: 15, course: 'ENG202', required_room_type: 'lecture', can_reassign: false },
        ],
      },
    });
    panel();
    expect(await screen.findByText('SCI101')).toBeTruthy();
    expect(screen.getByText('3 selected')).toBeTruthy();
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Select all' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByText('0 selected')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Find suitable rooms' }) as HTMLButtonElement).disabled).toBe(true);

    const laboratory = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Laboratory' });
    const lecture = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Lecture' });
    fireEvent.click(laboratory);
    expect(laboratory.checked).toBe(true);
    expect(screen.getByText('1 selected')).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /Select SCI101/ }).checked).toBe(true);
    expect(screen.queryByRole('checkbox', { name: /Select ENG201/ })).toBeNull();
    const pending = screen.getByRole<HTMLInputElement>('checkbox', { name: /Select MATH105/ });
    expect(pending.disabled).toBe(true);
    expect(pending.checked).toBe(false);

    fireEvent.click(lecture);
    expect(lecture.checked).toBe(true);
    expect(laboratory.checked).toBe(true);
    expect(screen.getByText('2 selected')).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /Select SCI101/ }).checked).toBe(true);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /Select ENG201/ }).checked).toBe(true);
    const restricted = screen.getByRole<HTMLInputElement>('checkbox', { name: /Select ENG202/ });
    expect(restricted.disabled).toBe(true);
    expect(restricted.checked).toBe(false);
    expect(screen.queryByRole('checkbox', { name: /Select FLD101/ })).toBeNull();

    fireEvent.click(laboratory);
    expect(laboratory.checked).toBe(false);
    expect(screen.getByText('1 selected')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /Select SCI101/ })).toBeNull();
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /Select ENG201/ }).checked).toBe(true);

    fireEvent.click(lecture);
    expect(lecture.checked).toBe(false);
    expect(screen.getByText('0 selected')).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /Select SCI101/ }).checked).toBe(false);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /Select ENG201/ }).checked).toBe(false);
    expect(screen.getByRole('checkbox', { name: /Select FLD101/ })).toBeTruthy();
  });

  it('keeps both room filters available when one has no matching schedules', async () => {
    panel();
    const lecture = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'Lecture' });
    const laboratory = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Laboratory' });
    expect(lecture.disabled).toBe(false);
    fireEvent.click(lecture);
    expect(screen.getByText('No schedules match the selected room types.')).toBeTruthy();
    expect(screen.getByText('0 selected')).toBeTruthy();
    expect(laboratory.disabled).toBe(false);
    expect(lecture.disabled).toBe(false);
    fireEvent.click(laboratory);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /Select SCI101/ }).checked).toBe(true);
  });

  it('shows compact summary stats and supports filtering and expanding individual records in Unsuccessful Room Transfers', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        ...data,
        cases: [],
        schedules: [
          data.schedules[0],
          { ...data.schedules[0], id: 12, course: 'ENG201', section: 'B', room: 'Room 201', day: 'Tuesday', start_time: '10:00', end_time: '11:00', meeting_type: 'lecture', required_room_type: 'lecture' },
          { ...data.schedules[0], id: 13, course: 'CS301', section: 'C', room: 'Lab 1', day: 'Wednesday', start_time: '13:00', end_time: '14:00' },
          { ...data.schedules[0], id: 14, course: 'BIO101', section: 'D', room: 'Lab 1', day: 'Thursday', start_time: '14:00', end_time: '15:00' },
        ],
      },
    });
    vi.mocked(api.post).mockResolvedValue({
      data: {
        ...plan,
        groups: [],
        meetings: [
          { ...data.schedules[0], mode: 'on-site' },
          { id: 12, course: 'ENG201', section: 'B', room: 'Room 201', day: 'Tuesday', start_time: '10:00', end_time: '11:00', mode: 'on-site' },
          { id: 13, course: 'CS301', section: 'C', room: 'Lab 1', day: 'Wednesday', start_time: '13:00', end_time: '14:00', mode: 'on-site' },
          { id: 14, course: 'BIO101', section: 'D', room: 'Lab 1', day: 'Thursday', start_time: '14:00', end_time: '15:00', mode: 'on-site' },
        ],
        unresolved: [
          { schedule_ids: [11], reason: 'No open laboratory room during this period.', reason_code: 'no_eligible_rooms' },
          { schedule_ids: [12], reason: 'Instructor has a conflicting class.', reason_code: 'faculty_conflict' },
          { schedule_ids: [13], reason: 'Available rooms do not match laboratory requirement.', reason_code: 'room_type_match' },
          { schedule_ids: [14], reason: 'Room capacity is insufficient for section size.', reason_code: 'capacity_limit' },
        ],
      },
    });

    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Find suitable rooms' }));

    const review = screen.getByRole('region', { name: 'Review proposed room schedule reassignments' });
    const suggestionsRegion = screen.getByRole('region', { name: 'Room suggestions' });
    const summaryCard = await screen.findByLabelText('Unsuccessful room transfers');
    expect(within(summaryCard).getByText('4')).toBeTruthy();
    expect(within(summaryCard).getByText('1')).toBeTruthy();
    expect(within(summaryCard).getByText('3')).toBeTruthy();
    expect(within(summaryCard).getByText('0')).toBeTruthy();
    expect(within(suggestionsRegion).queryByRole('button', { name: 'View Transfer Details' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Expand all' })).toBeNull();

    // Persistent header holds ready/failed counters and View Transfer Details outside scrollable results.
    expect(within(review).getByText('0 ready')).toBeTruthy();
    expect(within(review).getByText('4 failed')).toBeTruthy();
    const detailsButton = within(review).getByRole('button', { name: 'View Transfer Details' });
    fireEvent.click(detailsButton);

    const detailsDialog = await screen.findByRole('dialog', { name: 'Unsuccessful Room Transfers' });
    expect(within(detailsDialog).getByText('Room availability')).toBeTruthy();
    expect(within(detailsDialog).getByText('Instructor conflict')).toBeTruthy();
    expect(within(detailsDialog).getByText('Room type')).toBeTruthy();
    expect(within(detailsDialog).getByText('Capacity')).toBeTruthy();

    // Multiple records start collapsed until expanded.
    expect(within(detailsDialog).queryByText('No open laboratory room during this period.')).toBeNull();

    fireEvent.click(within(detailsDialog).getByRole('button', { name: 'Expand All' }));
    expect(within(detailsDialog).getByText('No open laboratory room during this period.')).toBeTruthy();
    expect(within(detailsDialog).getByText('Instructor has a conflicting class.')).toBeTruthy();

    fireEvent.click(within(detailsDialog).getByRole('button', { name: 'Collapse All' }));
    expect(within(detailsDialog).queryByText('No open laboratory room during this period.')).toBeNull();

    // Functional filtering with dynamic counts.
    fireEvent.click(within(detailsDialog).getByRole('button', { name: /Room Availability\s*1/ }));
    expect(within(detailsDialog).getByText('SCI101')).toBeTruthy();
    expect(within(detailsDialog).queryByText('ENG201')).toBeNull();
    fireEvent.click(within(detailsDialog).getByRole('button', { name: 'Expand All' }));
    expect(within(detailsDialog).getByText('No open laboratory room during this period.')).toBeTruthy();

    fireEvent.click(within(detailsDialog).getByRole('button', { name: /Scheduling Restrictions\s*3/ }));
    expect(within(detailsDialog).queryByText('SCI101')).toBeNull();
    expect(within(detailsDialog).getByText('ENG201')).toBeTruthy();
    expect(within(detailsDialog).getByText('CS301')).toBeTruthy();
    expect(within(detailsDialog).getByText('BIO101')).toBeTruthy();

    fireEvent.click(within(detailsDialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Unsuccessful Room Transfers' })).toBeNull());
  });

  it('displays room capacity when provided and highlights Sunday policy notices on day/time changes', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        ...data,
        rooms: [
          { id: 1, room_code: 'Lab 1', room_type: 'laboratory', status: 'not available' },
          { id: 2, room_code: 'Lab 2', room_type: 'laboratory', status: 'available', capacity: 40 },
        ],
      },
    });
    vi.mocked(api.post).mockResolvedValue({
      data: {
        ...plan,
        groups: [{
          key: 'single-11',
          workflow: 'approval',
          before: [row],
          after: [{ ...row, room_id: 2, day: 'Sunday', start_time: '09:00', end_time: '10:00' }],
        }],
      },
    });
    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Find suitable rooms' }));
    expect(await screen.findByText('Laboratory · Capacity: 40')).toBeTruthy();
    expect(screen.getByText('Day or time adjusted')).toBeTruthy();
    expect(screen.getByText(/Moves to Sunday\. If Sunday classes are off for your department/)).toBeTruthy();
  });

  it('separates unrelated schedules into individual records in Unsuccessful Room Transfers and preserves parent modal state', async () => {
    const sharedReason = 'No suitable replacement was verified within the search limit. Check room type, access, instructor availability and existing bookings.';
    vi.mocked(api.get).mockResolvedValue({
      data: {
        ...data,
        cases: [],
        schedules: [
          data.schedules[0],
          { ...data.schedules[0], id: 12, course: 'IT 115', section: 'BSIT 2F', room: 'Room TBA', day: 'Tuesday', start_time: '10:00', end_time: '11:00' },
          { ...data.schedules[0], id: 13, course: 'IT 116', section: 'BSIT 2F', room: 'Room TBA', day: 'Wednesday', start_time: '13:00', end_time: '14:00' },
        ],
      },
    });
    vi.mocked(api.post).mockResolvedValue({
      data: {
        ...plan,
        search_limit_reached: true,
        meetings: [
          { ...data.schedules[0], mode: 'on-site' },
          { id: 12, course: 'IT 115', section: 'BSIT 2F', room: 'Room TBA', day: 'Tuesday', start_time: '10:00', end_time: '11:00', mode: 'on-site' },
          { id: 13, course: 'IT 116', section: 'BSIT 2F', room: 'Room TBA', day: 'Wednesday', start_time: '13:00', end_time: '14:00', mode: 'on-site' },
        ],
        unresolved: [
          { schedule_ids: [11, 12], reason: sharedReason, reason_code: 'search_limit_reached' },
        ],
      },
    });

    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Find suitable rooms' }));

    const review = screen.getByRole('region', { name: 'Review proposed room schedule reassignments' });
    const suggestionsRegion = screen.getByRole('region', { name: 'Room suggestions' });
    const summaryCard = await screen.findByLabelText('Unsuccessful room transfers');
    expect(within(summaryCard).getAllByText('2')).toHaveLength(2);
    expect(within(summaryCard).getByText('0')).toBeTruthy();
    expect(within(summaryCard).getByText('1')).toBeTruthy();
    expect(within(summaryCard).getByText('Search limit reached')).toBeTruthy();
    expect(screen.getByText('Submit for approval')).toBeTruthy();

    // Verify scrolling results keeps View Transfer Details and search controls persistent outside scroll container.
    fireEvent.scroll(suggestionsRegion, { target: { scrollTop: 320 } });
    expect(within(suggestionsRegion).getByText('Available room suggestions')).toBeTruthy();
    expect(within(suggestionsRegion).queryByRole('button', { name: 'View Transfer Details' })).toBeNull();
    expect(within(suggestionsRegion).queryByRole('button', { name: 'Find suitable rooms' })).toBeNull();
    expect(within(review).getByText('1 ready')).toBeTruthy();
    expect(within(review).getByText('2 failed')).toBeTruthy();
    expect(within(review).getByRole('button', { name: 'Find suitable rooms' })).toBeTruthy();

    fireEvent.click(within(review).getByRole('button', { name: 'View Transfer Details' }));
    const detailsDialog = await screen.findByRole('dialog', { name: 'Unsuccessful Room Transfers' });
    expect(within(detailsDialog).getByText('IT 115')).toBeTruthy();
    expect(within(detailsDialog).getByText('SCI101')).toBeTruthy();
    expect(within(detailsDialog).getByText('BSIT 2F')).toBeTruthy();
    expect(within(detailsDialog).getByText('Tuesday 10:00 AM–11:00 AM')).toBeTruthy();
    expect(within(detailsDialog).getByText('Room TBA')).toBeTruthy();
    expect(within(detailsDialog).queryByText(/Could not transfer 2 classes/)).toBeNull();

    // Expanding shows the actual failure explanation on individual cards.
    fireEvent.click(within(detailsDialog).getByRole('button', { name: 'Expand All' }));
    expect(within(detailsDialog).getAllByText(sharedReason)).toHaveLength(2);

    // Closing the secondary modal with Escape preserves selections and ready proposals.
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Unsuccessful Room Transfers' })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Reassign Room Schedule' })).toBeTruthy();
    expect(screen.getByText('Submit for approval')).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: /Select IT 116/ }) as HTMLInputElement).checked).toBe(true);
  });

  it('hides the page WorkflowGuideButton while the Reassign Room Schedule modal is open', async () => {
    const rect = new DOMRect(0, 0, 120, 32);
    const rectsSpy = vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([rect] as unknown as DOMRectList);
    try {
      render(
        <MemoryRouter initialEntries={['/?recovery=2&recovery_semester=1']}>
          <WorkflowGuideButton guideId="rooms" />
          <RoomReassignmentPanel />
        </MemoryRouter>,
      );
      await screen.findByRole('dialog', { name: 'Reassign Room Schedule' });
      expect(await screen.findByText('SCI101')).toBeTruthy();
      await waitFor(() => expect(screen.queryByRole('button', { name: "Open this workflow's help guide" })).toBeNull());
      fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Reassign Room Schedule' })).toBeNull());
      expect(await screen.findByRole('button', { name: "Open this workflow's help guide" })).toBeTruthy();
    } finally {
      rectsSpy.mockRestore();
    }
  });

  it('displays a structured workspace skeleton while loading and recovers cleanly on error retry', async () => {
    let resolveLoad!: (value: { data: typeof data }) => void;
    let rejectLoad!: (reason?: unknown) => void;
    vi.mocked(api.get).mockImplementationOnce(() => new Promise((resolve, reject) => {
      resolveLoad = resolve;
      rejectLoad = reject;
    }));

    panel();
    const dialog = screen.getByRole('dialog', { name: 'Reassign Room Schedule' });
    expect(within(dialog).getByText('Loading semester…')).toBeTruthy();
    expect(within(dialog).getByRole('status').textContent).toContain('Preparing room reassignment workspace…');
    expect(dialog.querySelectorAll('.skeleton-shimmer').length).toBeGreaterThan(10);
    expect(within(dialog).getByRole('button', { name: 'Close modal' })).toBeTruthy();

    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    rejectLoad({ response: { data: { message: 'Temporary network error.' } } });
    expect((await within(dialog).findByRole('alert')).textContent).toContain('Temporary network error.');
    expect(within(dialog).queryByText('Preparing room reassignment workspace…')).toBeNull();

    vi.mocked(api.get).mockImplementationOnce(() => new Promise(resolve => { resolveLoad = resolve; }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Refresh' }));
    expect(await within(dialog).findByText('Preparing room reassignment workspace…')).toBeTruthy();

    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    resolveLoad({ data });
    expect(await within(dialog).findByText('SCI101')).toBeTruthy();
    expect(within(dialog).queryByText('Preparing room reassignment workspace…')).toBeNull();
  });

  it('keeps WorkflowGuideButton hidden while Unsuccessful Room Transfers is open and returns focus on close', async () => {
    const rect = new DOMRect(0, 0, 120, 32);
    const rectsSpy = vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([rect] as unknown as DOMRectList);
    vi.mocked(api.post).mockResolvedValue({
      data: {
        ...plan,
        groups: [],
        meetings: [{ ...data.schedules[0], mode: 'on-site' }],
        unresolved: [{ schedule_ids: [11], reason: 'Instructor has a conflicting class.', reason_code: 'faculty_conflict' }],
      },
    });

    try {
      render(
        <MemoryRouter initialEntries={['/?recovery=2&recovery_semester=1']}>
          <WorkflowGuideButton guideId="rooms" />
          <RoomReassignmentPanel />
        </MemoryRouter>,
      );

      await screen.findByText('SCI101');
      fireEvent.click(screen.getByRole('button', { name: 'Find suitable rooms' }));
      const viewButton = await screen.findByRole('button', { name: 'View Transfer Details' });
      viewButton.focus();
      fireEvent.click(viewButton);

      const detailsDialog = await screen.findByRole('dialog', { name: 'Unsuccessful Room Transfers' });
      expect(screen.queryByRole('button', { name: "Open this workflow's help guide" })).toBeNull();

      // Clicking Empty bucket filter shows clean empty state with reset action.
      fireEvent.click(within(detailsDialog).getByRole('button', { name: /Room Availability\s*0/ }));
      expect(within(detailsDialog).getByText('No transfers in this category')).toBeTruthy();
      fireEvent.click(within(detailsDialog).getByRole('button', { name: 'Show all (1)' }));
      expect(within(detailsDialog).getByText('SCI101')).toBeTruthy();

      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Unsuccessful Room Transfers' })).toBeNull());
      expect(document.activeElement).toBe(viewButton);
      expect(screen.getByRole('dialog', { name: 'Reassign Room Schedule' })).toBeTruthy();
    } finally {
      rectsSpy.mockRestore();
    }
  });
});
