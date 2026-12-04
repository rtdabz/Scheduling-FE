import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SchedulePdfInput } from '../ClassSchedules/SchedulerPanel/schedulePdf';
import { clearDataCache, isCacheFresh, setCachedData } from '../../lib/dataCache';
import ScheduleHistory from './ScheduleHistory';
import { LIVE_UPDATE_EVENT } from '../../lib/liveUpdates';

const { get, post, preview, toast, confirm, downloadFile } = vi.hoisted(() => ({
  get: vi.fn(), post: vi.fn(), preview: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  confirm: vi.fn(), downloadFile: vi.fn(),
}));
vi.mock('../../lib/api', () => ({ default: { get, post } }));
vi.mock('../../lib/currentUser', () => ({ fetchCurrentUser: vi.fn(async () => JSON.parse(localStorage.getItem('user')!)) }));
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast, confirm }) }));
vi.mock('../../lib/exportFile', () => ({ downloadFile }));
vi.mock('../ClassSchedules/SchedulerPanel/PrintSchedule', () => ({ default: () => null }));
vi.mock('../../components/scheduling/ScheduleApprovalPreviewModal', () => ({
  default: (props: { title: string; statusLabel: string; printInput: SchedulePdfInput; canAct: boolean; checks?: import('react').ReactNode }) => {
    preview(props);
    return <div role="dialog" aria-label={props.title}>{props.statusLabel}{props.checks}</div>;
  },
}));

const detail = {
  id: 9, can_reuse: true, schedule_id: null, semester_id: 1, academic_year: '2025-2026', semester: '1st',
  section_id: null, course_id: null, department_id: 3, schedule_label: 'CIT Class Schedule',
  schedule_count: 1, section_count: 1, action: 'schedule_approved_by_vpaa', snapshot: {},
  actor: { name: 'VPAA Santos', username: 'vpaa', role: 'vpaa' }, created_at: '2026-06-01T08:00:00Z',
  snapshots: [{
    id: 10, schedule_id: 42, section_id: 7, section_name: 'BSIT 1A', section_semester: '1st',
    section_year_level: 1, course_code: 'IT 101', course_name: 'Programming', units: 3,
    lecture_hours: 3, lab_hours: 0, department_name: 'Information Technology', department_code: 'CIT',
    snapshot: {
      semester_id: 1, department_id: 3, section_id: 7, course_id: 11,
      day: 'Monday', start_time: '07:00:00', end_time: '10:00:00', mode: 'on-site',
    },
  }],
};
type Detail = typeof detail & Record<string, unknown>;
/** The list row: everything but the per-class rows, which load from /schedule-history/{id}. */
const summaryOf = ({ snapshots: _snapshots, ...row }: Detail) => row;
const approval = summaryOf(detail);
const response = {
  data: [approval],
  meta: { current_page: 1, per_page: 25, total: 1, last_page: 1, from: 1, to: 1 },
};
const departments = [
  { id: 3, department_code: 'CIT', department_name: 'Information Technology' },
  { id: 4, department_code: 'CED', department_name: 'Education' },
];
const activeDestination = { id: 2, academic_year: '2026-2027', semester: '1st', is_active: true };
function mockHistory(entry: Detail = detail) {
  get.mockImplementation((url: string) => {
    if (url === '/semesters/active') return Promise.resolve({ data: activeDestination });
    if (url === '/departments') return Promise.resolve({ data: departments });
    return Promise.resolve(url === `/schedule-history/${entry.id}`
      ? { data: { data: entry } }
      : { data: { ...response, data: [summaryOf(entry)] } });
  });
}
const duplicateGuidance = 'These courses already have classes in the destination semester. Review them in Schedule Builder, or reuse this schedule in another compatible academic period.';

function rejectReuse(issues: object[]) {
  post.mockRejectedValue(Object.assign(new Error('Unprocessable'), {
    isAxiosError: true,
    response: { status: 422, data: { message: 'This schedule cannot be reused.', issues } },
  }));
}

beforeEach(() => {
  clearDataCache();
  vi.clearAllMocks();
  localStorage.setItem('user', JSON.stringify({ id: 4, role: 'secretary', department_id: 3, permissions: ['schedule.view', 'schedule.create'] }));
  mockHistory();
  confirm.mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('Schedule History VPAA approvals', () => {
  it('labels the missing historical actor in both the table and preview', async () => {
    mockHistory({ ...detail, actor: { name: null, username: null, role: null } } as unknown as Detail);

    render(<ScheduleHistory />);
    expect(await screen.findByText('Actor unavailable')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'View schedule' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('by Actor unavailable');
    expect(dialog.textContent).not.toContain('by null');
  });

  it('opens on VPAA approvals and skips the previously cached mixed list', async () => {
    setCachedData('page:schedule-overview:history:1:', {
      ...response,
      data: [
        { ...approval, id: 10, action: 'schedule_semester_archived', schedule_label: 'CIT semester snapshot' },
        approval,
      ],
    });
    render(<ScheduleHistory />);
    expect(screen.queryByText('CIT semester snapshot')).toBeNull();
    expect(await screen.findByRole('cell', { name: 'Approved by VPAA' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: '2025-2026' })).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: 'Department' })).toBeNull();
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'History type' }).value).toBe('approved');
    expect(get.mock.calls.map(([url]) => url)).toEqual(['/schedule-history']);
    expect(get).toHaveBeenCalledWith('/schedule-history', {
      params: { page: 1, per_page: 10, type: 'approved' },
    });
  });

  it('opens semester snapshots with a separate event label and reuse provenance', async () => {
    const snapshot = { ...detail, id: 11, action: 'schedule_semester_archived', reuse_source_version_ids: [9] };
    get.mockImplementation(async (url: string, options?: { params?: { type: string } }) => {
      if (url === '/schedule-history/11') return { data: { data: snapshot } };
      return { data: options?.params?.type === 'archived' ? { ...response, data: [snapshot] } : response };
    });

    render(<ScheduleHistory />);
    await screen.findByRole('cell', { name: 'Approved by VPAA' });
    fireEvent.change(screen.getByRole('combobox', { name: 'History type' }), { target: { value: 'archived' } });
    expect(screen.queryByRole('cell', { name: 'Approved by VPAA' })).toBeNull();
    expect(await screen.findByRole('cell', { name: 'Semester snapshot' })).toBeTruthy();
    expect(screen.getByText('Includes reused classes')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'View schedule' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Includes classes reused from history entry #9.')).toBeTruthy();
    expect(preview).toHaveBeenCalledWith(expect.objectContaining({ statusLabel: 'Semester snapshot', canAct: false }));
  });

  it('filters approvals by department for VPAA and resets to page one', async () => {
    localStorage.setItem('user', JSON.stringify({ id: 1, role: 'vpaa', permissions: ['schedule.view'] }));
    const cit = approval;
    const ced = { ...cit, id: 12, department_id: 4, schedule_label: 'CED Class Schedule' };
    get.mockImplementation((url: string, options?: { params: { page: number; department_id?: number } }) => {
      if (url === '/departments') return Promise.resolve({ data: departments });
      const page = options?.params.page ?? 1;
      const isCit = options?.params.department_id === 3;
      const data = isCit ? [cit] : [ced];
      const meta = isCit
        ? response.meta
        : { current_page: page, per_page: 10, total: 11, last_page: 2, from: page === 1 ? 1 : 11, to: page === 1 ? 10 : 11 };
      return Promise.resolve({ data: { data, meta } });
    });

    render(<ScheduleHistory />);
    const option = await screen.findByRole<HTMLOptionElement>('option', { name: 'CIT — Information Technology' });
    const departmentFilter = screen.getByRole('combobox', { name: 'Department' });
    const nextPage = screen.getByRole<HTMLButtonElement>('button', { name: 'Next page' });
    await waitFor(() => expect(nextPage.disabled).toBe(false));
    fireEvent.click(nextPage);
    await screen.findByText('Page 2 of 2');
    expect(get).toHaveBeenLastCalledWith('/schedule-history', {
      params: { page: 2, per_page: 10, type: 'approved' },
    });

    fireEvent.change(departmentFilter, { target: { value: option.value } });
    expect(await screen.findByRole('cell', { name: 'CIT Class Schedule' })).toBeTruthy();
    expect(screen.queryByRole('cell', { name: 'CED Class Schedule' })).toBeNull();
    expect(get).toHaveBeenLastCalledWith('/schedule-history', {
      params: { page: 1, per_page: 10, type: 'approved', department_id: 3 },
    });

    fireEvent.change(departmentFilter, { target: { value: '' } });
    expect(await screen.findByRole('cell', { name: 'CED Class Schedule' })).toBeTruthy();
    expect(get).toHaveBeenLastCalledWith('/schedule-history', {
      params: { page: 1, per_page: 10, type: 'approved' },
    });
  });

  it('keeps VPAA history usable and retries the department list on refresh', async () => {
    localStorage.setItem('user', JSON.stringify({ id: 1, role: 'vpaa', permissions: ['schedule.view'] }));
    get.mockImplementation((url: string) => url === '/departments'
      ? Promise.reject(new Error('Unavailable'))
      : Promise.resolve({ data: response }));
    render(<ScheduleHistory />);
    expect(await screen.findByRole('option', { name: 'Departments unavailable' })).toBeTruthy();
    expect(await screen.findByRole('cell', { name: 'CIT Class Schedule' })).toBeTruthy();

    mockHistory();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByRole('option', { name: 'CIT — Information Technology' })).toBeTruthy();
  });

  it('refreshes on term changes and approvals without letting an older response replace new history', async () => {
    const nextApproval = { ...approval, id: 10, schedule_label: 'Newly approved schedule' };
    render(<ScheduleHistory />);
    await screen.findByRole('cell', { name: 'CIT Class Schedule' });
    const lookup = get.getMockImplementation()!;
    let finishPeriodRefresh!: (value: { data: typeof response }) => void;
    get.mockImplementation((url: string) => url === '/schedule-history'
      ? new Promise(resolve => { finishPeriodRefresh = resolve; }) : lookup(url));
    await act(async () => { window.dispatchEvent(new CustomEvent(LIVE_UPDATE_EVENT, { detail: { topics: ['academic-period'] } })); });
    await waitFor(() => expect(finishPeriodRefresh).toBeTypeOf('function'));

    get.mockImplementation((url: string) => url === '/schedule-history'
      ? Promise.resolve({ data: { ...response, data: [nextApproval] } }) : lookup(url));
    await act(async () => { window.dispatchEvent(new CustomEvent(LIVE_UPDATE_EVENT, { detail: { topics: ['approvals'] } })); });
    await screen.findByRole('cell', { name: 'Newly approved schedule' });
    await act(async () => finishPeriodRefresh({ data: response }));
    expect(screen.queryByRole('cell', { name: 'CIT Class Schedule' })).toBeNull();
  });

  it('opens a past VPAA approval without loading the active semester', async () => {
    render(<ScheduleHistory />);
    fireEvent.click(await screen.findByRole('button', { name: 'View schedule' }));
    expect(await screen.findByRole('dialog', { name: 'CIT Class Schedule' })).toBeTruthy();
    expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({
      canAct: false,
      printInput: expect.objectContaining({
        historicalDocument: true,
        activeSemester: { id: 1, academic_year: '2025-2026', semester: '1st', is_active: false },
        sections: [expect.objectContaining({ id: '7', name: 'BSIT 1A', semesterId: 1 })],
        allSchedules: [expect.objectContaining({ id: '42', semesterId: 1, courseCode: 'IT 101', signatories: null })],
      }),
    }));
    expect(get.mock.calls.map(([url]) => url)).toEqual(['/schedule-history', '/schedule-history/9']);
  });

  it('loads class rows only when an entry is opened, once per entry', async () => {
    render(<ScheduleHistory />);
    const view = await screen.findByRole('button', { name: 'View schedule' });
    expect(get.mock.calls.map(([url]) => url)).toEqual(['/schedule-history']);

    fireEvent.click(view);
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Print schedule' }));
    await waitFor(() => expect(get.mock.calls.map(([url]) => url)).toEqual(['/schedule-history', '/schedule-history/9']));
  });

  it('reports a failed detail load without opening the preview', async () => {
    get.mockImplementation((url: string) => (url === '/schedule-history'
      ? Promise.resolve({ data: response })
      : Promise.reject(Object.assign(new Error('Server'), { isAxiosError: true, response: { status: 500, data: { message: 'Server error' } } }))));

    render(<ScheduleHistory />);
    fireEvent.click(await screen.findByRole('button', { name: 'View schedule' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Unable to open schedule', 'Server error'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('retains each submission cohort’s recorded signatories without a global override', async () => {
    const first = {
      prepared: [{ name: 'Original Secretary', title: 'Secretary' }],
      reviewed: { name: 'Original Dean', title: 'Dean' },
      recommended: { name: 'Original VPAA', title: 'VPAA' },
      approved: { name: 'Original President', title: 'President' },
      frozen: true,
    };
    const second = { ...first, reviewed: { name: 'Later Dean', title: 'Dean' } };
    mockHistory({
      ...detail, signatories: null, schedule_count: 2, section_count: 2,
      snapshots: [first, second].map((signatories, index) => ({
        ...detail.snapshots[0], id: 10 + index, schedule_id: 42 + index,
        section_id: 7 + index, section_name: `BSIT 1${index === 0 ? 'A' : 'B'}`,
        snapshot: { ...detail.snapshots[0].snapshot, section_id: 7 + index, signatories },
      })),
    });

    render(<ScheduleHistory />);
    fireEvent.click(await screen.findByRole('button', { name: 'View schedule' }));
    await screen.findByRole('dialog');
    expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({
      printInput: expect.objectContaining({
        historicalDocument: true,
        signatories: null,
        allSchedules: [
          expect.objectContaining({ sectionId: '7', signatories: first }),
          expect.objectContaining({ sectionId: '8', signatories: second }),
        ],
      }),
    }));
  });
});

describe('Schedule History reuse and JSON export', () => {
  it.each(['secretary', 'director'])('uses each history entry’s server ownership for a mixed %s department', async role => {
    localStorage.setItem('user', JSON.stringify({ id: 4, role, department_id: 3, department_program_count: 2, can_edit_program_ids: [20], permissions: ['schedule.view', 'schedule.create'] }));
    get.mockImplementation(async (url: string) => url === '/semesters/active' ? { data: activeDestination } : { data: { ...response, data: [
      { ...approval, id: 9, schedule_label: 'Head-managed schedule', can_reuse: false },
      { ...approval, id: 10, schedule_label: 'Office-managed schedule', can_reuse: true },
    ] } });
    post.mockResolvedValue({ data: { message: 'Created a draft.' } });
    render(<ScheduleHistory />);
    const blocked = within((await screen.findByText('Head-managed schedule')).closest('tr')!).getByRole('button', { name: 'Reuse schedule' }) as HTMLButtonElement;
    const allowed = within(screen.getByText('Office-managed schedule').closest('tr')!).getByRole('button', { name: 'Reuse schedule' }) as HTMLButtonElement;
    expect(blocked.disabled).toBe(true);
    await waitFor(() => expect(allowed.disabled).toBe(false));
    fireEvent.click(blocked);
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(allowed);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/schedule-history/10/reuse', { expected_active_semester_id: 2 }));
  });

  it('invalidates a pending reuse confirmation after a head is assigned, then restores access on deactivation', async () => {
    const user = { id: 4, role: 'secretary', department_id: 3, department_program_count: 2, can_edit_program_ids: [7, 8], permissions: ['schedule.create'] };
    localStorage.setItem('user', JSON.stringify(user));
    let finishConfirmation!: (value: boolean) => void;
    confirm.mockReturnValueOnce(new Promise(resolve => { finishConfirmation = resolve; }));
    render(<ScheduleHistory />);
    await screen.findByRole('button', { name: 'Reuse schedule' });
    const button = () => screen.getByRole('button', { name: 'Reuse schedule' }) as HTMLButtonElement;
    await waitFor(() => expect(button().disabled).toBe(false));
    fireEvent.click(button());
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    localStorage.setItem('user', JSON.stringify({ ...user, can_edit_program_ids: [8] }));
    mockHistory({ ...detail, can_reuse: false });
    act(() => { window.dispatchEvent(new CustomEvent(LIVE_UPDATE_EVENT, { detail: { topics: ['users'] } })); });
    await waitFor(() => expect(button().disabled).toBe(true));
    await act(async () => { finishConfirmation(true); });
    expect(post).not.toHaveBeenCalled();
    localStorage.setItem('user', JSON.stringify(user));
    mockHistory();
    act(() => { window.dispatchEvent(new CustomEvent(LIVE_UPDATE_EVENT, { detail: { topics: ['users'] } })); });
    await waitFor(() => expect(button().disabled).toBe(false));
  });

  it('keeps reuse disabled when the office manages no program', async () => {
    localStorage.setItem('user', JSON.stringify({ id: 4, role: 'secretary', department_id: 3, department_program_count: 2, can_edit_program_ids: [], permissions: ['schedule.create'] }));
    render(<ScheduleHistory />);
    const button = await screen.findByRole('button', { name: 'Reuse schedule' }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(true));
    fireEvent.click(button);
    expect(confirm).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('exports JSON without reusing the schedule', async () => {
    const blob = new Blob(['{}'], { type: 'application/json' });
    get.mockImplementation((url: string) => url.endsWith('/export')
      ? Promise.resolve({ data: blob, headers: { 'content-disposition': 'attachment; filename="wicars-schedule-cit-entry-9.json"' } })
      : Promise.resolve({ data: response }));
    render(<ScheduleHistory />);
    fireEvent.click(await screen.findByRole('button', { name: 'Export JSON' }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith(blob, 'wicars-schedule-cit-entry-9.json'));
    expect(get).toHaveBeenCalledWith('/schedule-history/9/export', { responseType: 'blob' });
    expect(post).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('reuses a schedule after confirmation and reports the result', async () => {
    post.mockResolvedValue({ data: { message: 'Created 1 draft class for 1 section.' } });
    render(<ScheduleHistory />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reuse schedule' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/schedule-history/9/reuse', { expected_active_semester_id: 2 }));
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmLabel: 'Reuse schedule', message: expect.stringContaining('2026-2027') }));
    expect(toast.success).toHaveBeenCalledWith('Schedule reused', 'Created 1 draft class for 1 section.');
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it('explains when the source period is active and skips the reuse mutation', async () => {
    get.mockImplementation(async (url: string) => url === '/semesters/active'
      ? { data: { ...activeDestination, id: detail.semester_id } }
      : { data: response });
    render(<ScheduleHistory />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reuse schedule' }));
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(
      'This schedule belongs to the active semester',
      expect.stringContaining('different academic year'),
    ));
    expect(confirm).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('refreshes cached schedule and dashboard data after reuse', async () => {
    const schedulerKey = 'scheduler:v18:secretary:4:all';
    const dashboardKey = 'dashboard:secretary:4';
    setCachedData(schedulerKey, { schedules: [] });
    setCachedData(dashboardKey, { schedule_count: 0 });
    post.mockResolvedValue({ data: { message: 'Created 1 draft class for 1 section.' } });

    render(<ScheduleHistory />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reuse schedule' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(isCacheFresh(schedulerKey)).toBe(false);
    expect(isCacheFresh(dashboardKey)).toBe(false);
  });

  it('explains every failed compatibility check', async () => {
    const issues = [
      { check: 'sections', message: 'Section BSIT 1A does not exist in the active semester.' },
      { check: 'facilities', message: 'BSIT 1A · IT 101: Room IT-201 is not available for scheduling.' },
      { check: 'snapshot', message: 'The saved hybrid meetings do not contain enough details to reuse safely.' },
      { check: 'future_check', message: 'This additional compatibility check needs attention.' },
    ];
    rejectReuse(issues);
    render(<ScheduleHistory />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reuse schedule' }));
    const dialog = await screen.findByRole('dialog', { name: 'Schedule not reused' });
    for (const issue of issues) expect(within(dialog).getByText(issue.message)).toBeTruthy();
    expect(dialog.textContent).toContain('4 issues to review. No classes were added.');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('shows all 146 already scheduled courses in 18 sections without extra controls', async () => {
    const issues = Array.from({ length: 146 }, (_, index) => ({
      check: 'conflicts',
      code: 'already_scheduled',
      section_name: `BSIT 1${String.fromCharCode(65 + index % 18)}`,
      course_code: `IT ${100 + index}`,
      message: `Existing class ${index + 1} must be reviewed.`,
    }));
    rejectReuse(issues);
    render(<ScheduleHistory />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reuse schedule' }));
    const dialog = await screen.findByRole('dialog', { name: 'Schedule not reused' });
    expect(dialog.textContent).toContain('146 issues to review. No classes were added.');
    expect(within(dialog).getAllByText(duplicateGuidance)).toHaveLength(1);
    expect(within(dialog).queryByText('Full details')).toBeNull();
    expect(dialog.querySelector('details')).toBeNull();
    expect(within(dialog).queryByRole('searchbox')).toBeNull();
    expect(within(dialog).queryByRole('group', { name: 'Issue categories' })).toBeNull();
    expect(within(dialog).getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent)).toEqual(['Close modal', 'Close']);
    expect(within(dialog).getByText('146 issues')).toBeTruthy();
    expect(within(dialog).getByText('18 affected sections')).toBeTruthy();
    expect(within(dialog).getAllByRole('heading', { level: 4 })).toHaveLength(18);
    const courseLists = within(dialog).getAllByRole('list', { name: / courses already scheduled$/ });
    expect(courseLists).toHaveLength(18);
    const courseCodes = courseLists.flatMap((list) => within(list).getAllByRole('listitem').map((item) => item.textContent));
    expect(courseCodes.sort()).toEqual(issues.map((issue) => issue.course_code).sort());
    const firstSection = within(dialog).getByRole('list', { name: 'BSIT 1A courses already scheduled' });
    expect(within(firstSection).getAllByRole('listitem')).toHaveLength(9);
    const lastSection = within(dialog).getByRole('list', { name: 'BSIT 1R courses already scheduled' });
    expect(within(lastSection).getAllByRole('listitem')).toHaveLength(8);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('groups legacy duplicate messages with one shared action and keeps other issues visible', async () => {
    const duplicateMessages = [
      'Section BSIT 1A already has IT 106 scheduled in the active semester. Delete that class first, or reuse a different schedule.',
      'Section BSIT 1A already has GEC 2 scheduled in the active semester. Delete that class first, or reuse a different schedule.',
    ];
    const roomMessage = 'BSIT 1A · IT 101: Room IT-201 is not available for scheduling.';
    rejectReuse([
      ...duplicateMessages.map((message) => ({ check: 'conflicts', message })),
      { check: 'facilities', message: roomMessage },
    ]);
    render(<ScheduleHistory />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reuse schedule' }));
    const dialog = await screen.findByRole('dialog', { name: 'Schedule not reused' });
    const courses = within(dialog).getByRole('list', { name: 'BSIT 1A courses already scheduled' });
    expect(within(courses).getAllByRole('listitem').map((item) => item.textContent).sort()).toEqual(['GEC 2', 'IT 106']);
    expect(within(dialog).getAllByText(duplicateGuidance)).toHaveLength(1);
    expect(within(dialog).queryByText('Full details')).toBeNull();
    expect(dialog.querySelector('details')).toBeNull();
    for (const message of duplicateMessages) expect(within(dialog).queryByText(message)).toBeNull();
    expect(within(dialog).getByRole('heading', { name: 'Already scheduled', level: 3 })).toBeTruthy();
    expect(within(dialog).getByRole('heading', { name: 'Rooms and facilities', level: 3 })).toBeTruthy();
    expect(within(dialog).getByText(roomMessage)).toBeTruthy();
  });

  it('keeps keyboard focus in the issues dialog and restores it after dismissal', async () => {
    rejectReuse([{ check: 'sections', message: 'Section BSIT 1A does not exist in the active semester.' }]);
    render(<ScheduleHistory />);
    const opener = await screen.findByRole('button', { name: 'Reuse schedule' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Schedule not reused' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    const close = within(dialog).getByRole('button', { name: 'Close modal' });
    close.focus();
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(close);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Schedule not reused' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Reuse schedule' }));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('retains incomplete duplicate details once without adding an empty course', async () => {
    const incomplete = 'The existing class needs a manual review.';
    rejectReuse([
      { check: 'conflicts', code: 'already_scheduled', section_name: 'BSIT 1A', course_code: 'IT 101', message: 'IT 101 is already scheduled.' },
      { check: 'conflicts', code: 'already_scheduled', section_name: 'BSIT 1A', message: incomplete },
    ]);
    render(<ScheduleHistory />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reuse schedule' }));
    const dialog = await screen.findByRole('dialog', { name: 'Schedule not reused' });
    const courses = within(dialog).getByRole('list', { name: 'BSIT 1A courses already scheduled' });
    expect(within(courses).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['IT 101']);
    expect(within(dialog).getAllByText(incomplete)).toHaveLength(1);
    expect(within(dialog).queryByText('Full details')).toBeNull();
    expect(dialog.textContent).toContain('2 issues to review. No classes were added.');
  });

  it('reports failures without issue details through the existing error toast', async () => {
    post.mockRejectedValue(Object.assign(new Error('Unavailable'), {
      isAxiosError: true,
      response: { status: 503, data: { message: 'Schedule reuse is temporarily unavailable.' } },
    }));
    render(<ScheduleHistory />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reuse schedule' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Reuse failed', 'Schedule reuse is temporarily unavailable.'));
    expect(screen.queryByRole('dialog', { name: 'Schedule not reused' })).toBeNull();
  });

  it('does not reuse when the confirmation is cancelled', async () => {
    confirm.mockResolvedValue(false);
    render(<ScheduleHistory />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reuse schedule' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(post).not.toHaveBeenCalled();
  });

  it('hides Reuse from accounts that cannot build schedules', async () => {
    localStorage.setItem('user', JSON.stringify({ id: 1, role: 'vpaa', permissions: ['schedule.view'] }));
    render(<ScheduleHistory />);
    expect(await screen.findByRole('button', { name: 'Export JSON' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reuse schedule' })).toBeNull();
  });
});
