import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RoomPeriodSelect from '../../components/rooms/RoomPeriodSelect';
import type { RoomRequest } from '../../lib/roomRequests';
import { RequestPreviewModal, RequestsModal } from './RoomRequestModals';

vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast: {}, confirm: vi.fn() }) }));
vi.mock('../../hooks/useLiveRefresh', () => ({ useLiveRevision: () => 0 }));

afterEach(cleanup);

const request = (overrides: Partial<RoomRequest> = {}): RoomRequest => ({
  id: 1, status: 'revoked', purpose: 'Lecture space', review_remarks: 'Latest revocation reason',
  room: null, academic_semester: null, requesting_department: null, owner_department: null,
  requester: null, reviewer: { id: 17, name: 'Original Approver' },
  reviewed_at: '2026-11-01T08:00:00+08:00', created_at: '2026-11-01T07:00:00+08:00', windows: [],
  ...overrides,
});

const preview = (value: RoomRequest) => render(
  <RequestPreviewModal request={value} departmentId={null} onClose={vi.fn()} onChanged={vi.fn()} />,
);

describe('room request actor history', () => {
  it('keeps approval and revocation actors, times and remarks in separate recorded entries', () => {
    preview(request({ decisions: [
      { event: 'room_request_approved', occurred_at: '2026-11-01T08:00:00+08:00',
        actor: { id: 17, name: 'Original Approver' }, before_status: 'pending', after_status: 'approved', remarks: 'Original approval reason' },
      { event: 'room_request_revoked', occurred_at: '2026-11-02T09:00:00+08:00',
        actor: { id: 29, name: 'Replacement Revoker' }, before_status: 'approved', after_status: 'revoked', remarks: 'Recorded revocation reason' },
    ] }));

    const approval = screen.getByText('Room grant approved').closest('li')!;
    const revocation = screen.getByText('Room grant revoked').closest('li')!;
    expect(within(approval).getByText('Original Approver')).toBeTruthy();
    expect(within(approval).getByText('Original approval reason')).toBeTruthy();
    expect(within(approval).queryByText('Replacement Revoker')).toBeNull();
    expect(within(approval).getByText(/8:00/)).toBeTruthy();
    expect(within(revocation).getByText('Replacement Revoker')).toBeTruthy();
    expect(within(revocation).getByText('Recorded revocation reason')).toBeTruthy();
    expect(within(revocation).queryByText('Original Approver')).toBeNull();
    expect(within(revocation).getByText(/9:00/)).toBeTruthy();
    expect(screen.queryByText('Latest revocation reason')).toBeNull();
  });

  it('leaves a missing recorded decision actor unavailable instead of using the old reviewer', () => {
    preview(request({ decisions: [
      { event: 'room_request_revoked', occurred_at: '2026-11-02T09:00:00+08:00',
        actor: null, before_status: 'approved', after_status: 'revoked', remarks: 'Recorded reason' },
    ] }));

    const entry = screen.getByText('Room grant revoked').closest('li')!;
    expect(within(entry).getByText('Actor unavailable')).toBeTruthy();
    expect(screen.queryByText('Original Approver')).toBeNull();
  });

  it('keeps legacy revocation remarks unattributed and the original review separate', () => {
    preview(request());

    const original = screen.getByText('Original review').closest('section')!;
    const remarks = screen.getByText('Reason for revoking').closest('section')!;
    expect(within(original).getByText('Original Approver')).toBeTruthy();
    expect(within(remarks).getByText('Latest revocation reason')).toBeTruthy();
    expect(within(remarks).getByText('The actor for these remarks was not recorded.')).toBeTruthy();
    expect(within(remarks).queryByText('Original Approver')).toBeNull();
  });
});

describe('RequestsModal refinements', () => {
  it('shows contextual empty messages in history based on period availability and selection', () => {
    const { rerender } = render(
      <RequestsModal
        requests={[]}
        status="ready"
        errorMessage={null}
        departmentId={10}
        onRetry={vi.fn()}
        onClose={vi.fn()}
        onPreview={vi.fn()}
        readOnly
        hasPeriods={false}
        hasSelectedPeriod={false}
      />,
    );
    expect(screen.getByText('No past academic periods')).toBeTruthy();

    rerender(
      <RequestsModal
        requests={[]}
        status="ready"
        errorMessage={null}
        departmentId={10}
        onRetry={vi.fn()}
        onClose={vi.fn()}
        onPreview={vi.fn()}
        readOnly
        hasPeriods
        hasSelectedPeriod={false}
      />,
    );
    expect(screen.getByText('Select an academic period')).toBeTruthy();

    rerender(
      <RequestsModal
        requests={[]}
        status="ready"
        errorMessage={null}
        departmentId={10}
        onRetry={vi.fn()}
        onClose={vi.fn()}
        onPreview={vi.fn()}
        readOnly
        hasPeriods
        hasSelectedPeriod
      />,
    );
    expect(screen.getByText('No historical requests')).toBeTruthy();

    const receivedOnly = request({
      id: 42,
      status: 'approved',
      requesting_department: { id: 20, code: 'CCJPS', name: 'College of Criminal Justice' },
      owner_department: { id: 10, code: 'CCS', name: 'College of Computer Studies' },
      room: { id: 5, room_code: 'CCS-101', building: 'Main', room_type: 'lecture', department_id: 10, is_archived: false },
    });
    rerender(
      <RequestsModal
        requests={[receivedOnly]}
        status="ready"
        errorMessage={null}
        departmentId={10}
        onRetry={vi.fn()}
        onClose={vi.fn()}
        onPreview={vi.fn()}
        readOnly
        hasPeriods
        hasSelectedPeriod
      />,
    );
    expect(screen.getByText('No outgoing historical requests')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /Requestee/ }));
    expect(screen.getByText('CCS-101')).toBeTruthy();
  });

  it('wires Back and View history actions cleanly', () => {
    const onHistory = vi.fn();
    const { rerender } = render(
      <RequestsModal
        requests={[]}
        status="ready"
        errorMessage={null}
        departmentId={10}
        onRetry={vi.fn()}
        onClose={vi.fn()}
        onPreview={vi.fn()}
        onHistory={onHistory}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'View history' }));
    expect(onHistory).toHaveBeenCalledTimes(1);

    const onBack = vi.fn();
    rerender(
      <RequestsModal
        requests={[]}
        status="ready"
        errorMessage={null}
        departmentId={10}
        onRetry={vi.fn()}
        onClose={vi.fn()}
        onPreview={vi.fn()}
        onBack={onBack}
        readOnly
        hasPeriods
        hasSelectedPeriod={false}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('sorts Requested Window chronologically by weekday and start time', () => {
    const fridayReq = request({
      id: 101,
      status: 'pending',
      requesting_department: { id: 10, code: 'CCS', name: 'CCS' },
      owner_department: { id: 20, code: 'CED', name: 'CED' },
      room: { id: 1, room_code: 'RM-FRI', building: 'North', room_type: 'lecture', department_id: 20, is_archived: false },
      windows: [{ day: 'Friday', start_time: '08:00', end_time: '09:00' }],
    });
    const mondayReq = request({
      id: 102,
      status: 'pending',
      requesting_department: { id: 10, code: 'CCS', name: 'CCS' },
      owner_department: { id: 20, code: 'CED', name: 'CED' },
      room: { id: 2, room_code: 'RM-MON', building: 'South', room_type: 'lecture', department_id: 20, is_archived: false },
      windows: [{ day: 'Monday', start_time: '10:00', end_time: '11:00' }],
    });

    render(
      <RequestsModal
        requests={[fridayReq, mondayReq]}
        status="ready"
        errorMessage={null}
        departmentId={10}
        onRetry={vi.fn()}
        onClose={vi.fn()}
        onPreview={vi.fn()}
      />,
    );

    const sortButton = screen.getByRole('button', { name: 'Sort by Requested Window' });
    fireEvent.click(sortButton);

    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('RM-MON')).toBeTruthy();
    expect(within(rows[1]).getByText('RM-FRI')).toBeTruthy();
  });
});

describe('RoomPeriodSelect', () => {
  it('links its helper hint via aria-describedby while keeping exact combobox name', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <RoomPeriodSelect
        periods={[{ id: 7, academic_year: '2025-2026', semester: '1st' }]}
        value={null}
        hint="Select an academic period to view its historical requests."
        onChange={onChange}
      />,
    );

    const select = screen.getByRole('combobox', { name: 'Academic period' });
    expect(select.getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByText('Select an academic period to view its historical requests.')).toBeTruthy();
    fireEvent.change(select, { target: { value: '7' } });
    expect(onChange).toHaveBeenCalledWith(7);

    rerender(
      <RoomPeriodSelect
        periods={[]}
        value={null}
        disabled
        onChange={onChange}
      />,
    );
    const disabledSelect = screen.getByRole('combobox', { name: 'Academic period' }) as HTMLSelectElement;
    expect(disabledSelect.disabled).toBe(true);
    expect(screen.getByRole('option', { name: 'No past academic periods available' })).toBeTruthy();
  });
});
