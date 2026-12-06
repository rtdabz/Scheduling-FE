import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../../lib/api';
import { CourseAdditionAction } from './ScheduleAmendments';

const { toastSuccess } = vi.hoisted(() => ({ toastSuccess: vi.fn() }));
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast: { success: toastSuccess } }) }));
vi.mock('../../lib/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../../lib/liveUpdates', () => ({ publishLiveTopics: vi.fn(), LIVE_UPDATE_EVENT: 'wicars:live-update' }));

const lecture = { room_type: 'lecture', modes: ['on-site', 'online'] };
const section = {
  available: true,
  amendments: [],
  unscheduled_courses: [{
    id: 8, course_code: 'IT 102', course_name: 'Networking', pending: false, required_minutes: 180,
    meeting_formats: {
      regular: [{ ...lecture, minutes: 180, meeting_type: null }],
      split: Array.from({ length: 2 }, () => ({ ...lecture, minutes: 90, meeting_type: 'lecture' })),
      field: [{ minutes: 180, room_type: 'field', modes: ['field'], meeting_type: null }],
    },
    delivery_modes: { regular: ['on-site', 'online'], split: ['on-site', 'online'], field: ['field'] },
  }],
};

const firstMeeting = { day: 'Monday', start_time: '07:00', end_time: '08:30', mode: 'on-site', room_id: 22, meeting_type: 'lecture', room_name: 'Lecture 101' };
const secondMeeting = { ...firstMeeting, day: 'Wednesday' };
const splitOption = { meeting_format: 'split', meetings: [firstMeeting, secondMeeting] };
const regularOption = {
  meeting_format: 'regular', delivery_mode: 'on-site', meetings: [{ ...firstMeeting, end_time: '10:00', meeting_type: null }],
};
const onlineMeeting = { ...secondMeeting, mode: 'online', room_id: null, room_name: null };

const amendment = {
  id: 12,
  original_submission_id: 4,
  semester_id: 3,
  status: 'pending_vpaa',
  reason: 'Required course added after approval',
  course_snapshot: { course_code: 'IT 102', course_name: 'Networking' },
  section: { section_name: 'BSIT 1A' },
  department: { department_name: 'Information Technology' },
  meetings: [{ day: 'Monday', start_time: '10:00', end_time: '11:00', mode: 'online', room_id: null }],
};

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('Schedule Additions', () => {
  it('offers Hybrid under Split, constrains Regular delivery, and submits a complete Hybrid Split', async () => {
    const course = section.unscheduled_courses[0];
    const eligible = {
      ...course,
      required_minutes: 180,
      meeting_formats: { ...course.meeting_formats, hybrid_split: [{}, {}] },
      delivery_modes: { ...course.delivery_modes, hybrid_split: ['hybrid'] },
    };
    const onlineOption = { meeting_format: 'split', delivery_mode: 'online', meetings: [{ ...onlineMeeting, day: 'Monday' }, onlineMeeting] };
    const hybridOption = { meeting_format: 'hybrid_split', delivery_mode: 'hybrid', meetings: [firstMeeting, onlineMeeting] };
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: { ...section, unscheduled_courses: [eligible] } })
      .mockResolvedValueOnce({ data: { recommendations: [regularOption], blockers: [] } })
      .mockResolvedValueOnce({ data: { recommendations: [splitOption], blockers: [] } })
      .mockResolvedValueOnce({ data: { recommendations: [onlineOption], blockers: [] } })
      .mockResolvedValueOnce({ data: { recommendations: [hybridOption], blockers: [] } })
      .mockResolvedValueOnce({ data: section });
    vi.mocked(api.post).mockResolvedValue({ data: amendment });
    render(<CourseAdditionAction sectionId="7" semesterId={3} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Request Course Addition for IT 102' }));
    const form = within(screen.getByRole('dialog'));
    const format = within(form.getByRole('group', { name: 'Meeting format' }));
    const delivery = within(form.getByRole('group', { name: 'Delivery mode' }));
    expect((format.getByRole('radio', { name: 'Regular' }) as HTMLInputElement).checked).toBe(true);
    expect((delivery.getByRole('radio', { name: 'On-site' }) as HTMLInputElement).checked).toBe(true);
    expect(delivery.getByRole('radio', { name: 'Online' })).toBeTruthy();
    expect(delivery.queryByRole('radio', { name: 'Hybrid' })).toBeNull();
    expect(format.queryByRole('radio', { name: 'Hybrid Split' })).toBeNull();
    await form.findByRole('radio', { name: 'Regular · On-site option 1' });

    fireEvent.click(format.getByRole('radio', { name: 'Split' }));
    expect(delivery.getAllByRole('radio').map((input) => (input as HTMLInputElement).value)).toEqual(['on-site', 'hybrid', 'online']);
    fireEvent.click(await form.findByRole('radio', { name: 'Split option 1' }));

    fireEvent.click(delivery.getByRole('radio', { name: 'Online' }));
    expect(await form.findByRole('radio', { name: 'Split · Online option 1' })).toBeTruthy();
    expect(form.getAllByText('Online / Virtual')).toHaveLength(2);
    expect(api.get).toHaveBeenLastCalledWith('/sections/7/schedule-amendments/recommendations', expect.objectContaining({
      params: expect.objectContaining({ meeting_format: 'split', delivery_mode: 'online' }),
    }));
    expect((form.getByRole('button', { name: 'Submit to Dean' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(delivery.getByRole('radio', { name: 'Hybrid' }));
    fireEvent.click(await form.findByRole('radio', { name: 'Hybrid Split option 1' }));
    expect(form.getByText('Lecture 101')).toBeTruthy();
    expect(form.getByText('Online / Virtual')).toBeTruthy();
    expect(api.get).toHaveBeenLastCalledWith('/sections/7/schedule-amendments/recommendations', expect.objectContaining({
      params: expect.objectContaining({ meeting_format: 'hybrid_split', delivery_mode: 'hybrid' }),
    }));
    fireEvent.change(form.getByLabelText('Reason'), { target: { value: 'New curriculum requirement' } });
    fireEvent.click(form.getByRole('button', { name: 'Submit to Dean' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/sections/7/schedule-amendments', {
      course_id: 8, expected_active_semester_id: 3, reason: 'New curriculum requirement', meeting_format: 'hybrid_split',
      meetings: [
        { day: 'Monday', start_time: '07:00', end_time: '08:30', mode: 'on-site', room_id: 22, meeting_type: 'lecture' },
        { day: 'Wednesday', start_time: '07:00', end_time: '08:30', mode: 'online', room_id: null, meeting_type: 'lecture' },
      ],
    }));
  });

  it('offers On-site and Hybrid for Integrated and keeps the lab on-site in the recommendations', async () => {
    const course = section.unscheduled_courses[0];
    const integrated = {
      ...course,
      meeting_formats: { regular: [{}], integrated: [{}, {}] },
      delivery_modes: { regular: ['on-site'], integrated: ['on-site', 'hybrid'] },
    };
    const lab = { ...firstMeeting, meeting_type: 'laboratory', room_name: 'CIT Lab' };
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: { ...section, unscheduled_courses: [integrated] } })
      .mockResolvedValueOnce({ data: { recommendations: [regularOption], blockers: [] } })
      .mockResolvedValue({ data: { recommendations: [], blockers: [] } });
    render(<CourseAdditionAction sectionId="7" semesterId={3} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Request Course Addition for IT 102' }));
    const form = within(screen.getByRole('dialog'));
    const formats = within(form.getByRole('group', { name: 'Meeting format' }));
    const delivery = within(form.getByRole('group', { name: 'Delivery mode' }));
    expect(formats.queryByRole('radio', { name: 'Split' })).toBeNull();
    fireEvent.click(formats.getByRole('radio', { name: 'Integrated' }));
    expect(delivery.getAllByRole('radio').map((input) => (input as HTMLInputElement).value)).toEqual(['on-site', 'hybrid']);
    vi.mocked(api.get).mockResolvedValueOnce({ data: { recommendations: [{
      meeting_format: 'integrated', delivery_mode: 'hybrid', meetings: [onlineMeeting, lab],
    }], blockers: [] } });
    fireEvent.click(delivery.getByRole('radio', { name: 'Hybrid' }));
    expect(await form.findByRole('radio', { name: 'Integrated Hybrid option 1' })).toBeTruthy();
    expect(form.getByText('Online / Virtual')).toBeTruthy();
    expect(form.getByText('CIT Lab')).toBeTruthy();
    expect(api.get).toHaveBeenLastCalledWith('/sections/7/schedule-amendments/recommendations', expect.objectContaining({
      params: expect.objectContaining({ meeting_format: 'integrated', delivery_mode: 'hybrid' }),
    }));
    fireEvent.click(formats.getByRole('radio', { name: 'Regular' }));
    expect(delivery.queryByRole('radio', { name: 'Hybrid' })).toBeNull();
    expect((delivery.getByRole('radio', { name: 'On-site' }) as HTMLInputElement).checked).toBe(true);
  });

  it('automatically recommends a complete split and submits only the selected meetings', async () => {
    let failRefresh!: (reason: Error) => void;
    const refresh = new Promise((_resolve, reject) => { failRefresh = reject; });
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: section })
      .mockResolvedValueOnce({ data: { recommendations: [regularOption], blockers: [] } })
      .mockResolvedValueOnce({ data: { recommendations: [splitOption], blockers: [] } })
      .mockReturnValueOnce(refresh);
    vi.mocked(api.post).mockResolvedValue({ data: { ...amendment, status: 'pending_dean' } });
    render(<CourseAdditionAction sectionId="7" semesterId={3} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Request Course Addition for IT 102' }));
    const form = within(screen.getByRole('dialog'));
    fireEvent.click(within(form.getByRole('group', { name: 'Meeting format' })).getByRole('radio', { name: 'Split' }));
    const option = await form.findByRole('radio', { name: 'Split option 1' });
    expect(api.get).toHaveBeenCalledWith('/sections/7/schedule-amendments/recommendations', expect.objectContaining({
      params: { course_id: 8, cohort: 1, expected_active_semester_id: 3, meeting_format: 'split', delivery_mode: 'on-site' },
    }));
    expect(form.getAllByText('7:00 AM – 8:30 AM')).toHaveLength(2);
    expect(form.getByText('Wednesday')).toBeTruthy();
    expect(form.queryByLabelText('End time')).toBeNull();
    const submit = form.getByRole('button', { name: 'Submit to Dean' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(option);
    fireEvent.change(form.getByLabelText('Reason'), { target: { value: 'Required course added after approval' } });
    fireEvent.click(submit);

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/sections/7/schedule-amendments', {
      course_id: 8,
      expected_active_semester_id: 3,
      reason: 'Required course added after approval',
      meeting_format: 'split',
      meetings: [
        { day: 'Monday', start_time: '07:00', end_time: '08:30', mode: 'on-site', room_id: 22, meeting_type: 'lecture' },
        { day: 'Wednesday', start_time: '07:00', end_time: '08:30', mode: 'on-site', room_id: 22, meeting_type: 'lecture' },
      ],
    }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('IT 102 · Awaiting Dean review')).toBeTruthy();
    expect(toastSuccess).toHaveBeenCalledExactlyOnceWith('Submitted to Dean', 'IT 102 is awaiting Dean approval.');
    expect(screen.queryByRole('button', { name: 'Request Course Addition for IT 102' })).toBeNull();
    failRefresh(new Error('Section refresh failed.'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('IT 102 · Awaiting Dean review')).toBeTruthy();
  });

  it('shows a newly attached course when the open section receives a curriculum update', async () => {
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: { ...section, unscheduled_courses: [] } })
      .mockResolvedValueOnce({ data: section });
    render(<CourseAdditionAction sectionId="7" semesterId={3} />);
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('region', { name: 'Schedule Additions' })).toBeNull();
    fireEvent(window, new CustomEvent('wicars:live-update', { detail: { topics: ['curriculum'] } }));
    expect(await screen.findByRole('button', { name: 'Request Course Addition for IT 102' })).toBeTruthy();
  });

  it('submits all recommended sections as one request from the toolbar action', async () => {
    const affected = [
      { section_id: 7, section_name: 'BSIT 1A', status: 'recommended' },
      { section_id: 8, section_name: 'BSIT 1B', status: 'recommended' },
      { section_id: 9, section_name: 'BSIT 1C', status: 'recommended' },
    ];
    const section_placements = affected.map((item, index) => ({
      ...item, meeting_format: 'regular', meetings: [{ ...regularOption.meetings[0], room_id: 22 + index }],
    }));
    vi.mocked(api.get).mockResolvedValueOnce({ data: section }).mockResolvedValueOnce({ data: {
      affected_sections: affected, blockers: [], recommendations: [{ ...regularOption, section_placements }],
    } }).mockResolvedValueOnce({ data: section });
    vi.mocked(api.post).mockResolvedValue({ data: amendment });
    render(<CourseAdditionAction sectionId="7" semesterId={3} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Request Course Addition for IT 102' }));
    const dialog = within(screen.getByRole('dialog'));
    expect((await dialog.findByRole('list', { name: 'Affected sections' })).textContent).toContain('BSIT 1C');
    fireEvent.click(dialog.getByRole('radio', { name: 'Regular · On-site option 1' }));
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'New curriculum requirement' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Submit to Dean' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledExactlyOnceWith('/sections/7/schedule-amendments', {
      course_id: 8, expected_active_semester_id: 3, reason: 'New curriculum requirement',
      section_placements: [7, 8, 9].map((section_id, index) => ({
        section_id, meeting_format: 'regular',
        meetings: [{ day: 'Monday', start_time: '07:00', end_time: '10:00', mode: 'on-site', room_id: 22 + index, meeting_type: null }],
      })),
    }));
    expect(screen.queryByRole('region', { name: 'Schedule Additions' })).toBeNull();
  });

  it('identifies the blocked section and prevents submitting a partial plan', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ data: section }).mockResolvedValueOnce({ data: {
      affected_sections: [
        { section_id: 7, section_name: 'BSIT 1A', status: 'recommended' },
        { section_id: 8, section_name: 'BSIT 1B', status: 'blocked' },
      ],
      blockers: [{ section_id: 8, section_name: 'BSIT 1B', message: 'No compatible laboratory is open.' }],
      recommendations: [],
    } });
    render(<CourseAdditionAction sectionId="7" semesterId={3} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Request Course Addition for IT 102' }));
    expect(await screen.findByText('BSIT 1B · Blocked')).toBeTruthy();
    expect(screen.getByText('No compatible laboratory is open.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Submit to Dean' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('clears the toolbar indicator after final approval', async () => {
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: { ...section, amendments: [amendment] } })
      .mockResolvedValueOnce({
        data: { ...section, unscheduled_courses: [], amendments: [{ ...amendment, status: 'approved' }] },
      });
    render(<CourseAdditionAction sectionId="7" semesterId={3} />);
    expect(await screen.findByText('IT 102 · Awaiting VPAA review')).toBeTruthy();

    fireEvent(window, new CustomEvent('wicars:live-update', { detail: { topics: ['approvals'] } }));

    await waitFor(() => expect(screen.queryByTitle('Course Addition under review')).toBeNull());
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('shows blockers when filtering by a format and clears the previous selection', async () => {
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: section })
      .mockResolvedValueOnce({ data: { recommendations: [regularOption], blockers: [] } })
      .mockResolvedValueOnce({ data: { recommendations: [], blockers: [{
        meeting_format: 'field', message: 'No slot fits the 180-minute meeting.', details: ['No usable room is available for the selected delivery.'],
      }] } });
    render(<CourseAdditionAction sectionId="7" semesterId={3} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Request Course Addition for IT 102' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(await dialog.findByRole('radio', { name: 'Regular · On-site option 1' }));
    const format = within(dialog.getByRole('group', { name: 'Meeting format' }));
    expect(format.queryByRole('radio', { name: 'Integrated' })).toBeNull();
    fireEvent.click(format.getByRole('radio', { name: 'Field' }));
    expect(await dialog.findByText('No placement found for this course.')).toBeTruthy();
    expect(dialog.getByText('No usable room is available for the selected delivery.')).toBeTruthy();
    expect((dialog.getByRole('button', { name: 'Submit to Dean' }) as HTMLButtonElement).disabled).toBe(true);
    expect(api.get).toHaveBeenLastCalledWith('/sections/7/schedule-amendments/recommendations', expect.objectContaining({
      params: { course_id: 8, cohort: 1, expected_active_semester_id: 3, meeting_format: 'field', delivery_mode: 'field' },
    }));
  });

  it('preserves the reason and allows a new search when the placement conflicts at submission', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ data: section }).mockResolvedValue({
      data: { recommendations: [regularOption], blockers: [] },
    });
    vi.mocked(api.post).mockRejectedValueOnce({
      response: { data: { violations: [{ message: 'The lecture room is now occupied.' }] } },
    });
    render(<CourseAdditionAction sectionId="7" semesterId={3} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Request Course Addition for IT 102' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(await dialog.findByRole('radio', { name: 'Regular · On-site option 1' }));
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'New curriculum requirement' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Submit to Dean' }));
    expect(await dialog.findByText('The lecture room is now occupied.')).toBeTruthy();
    expect(toastSuccess).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Refresh placements' }));
    expect(await dialog.findByRole('radio', { name: 'Regular · On-site option 1' })).toBeTruthy();
    expect((dialog.getByLabelText('Reason') as HTMLTextAreaElement).value).toBe('New curriculum requirement');
  });
  it('shows the course action and a pending indicator without a separate section panel', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        ...section,
        amendments: [{ ...amendment, course_id: 9, course_snapshot: { course_code: 'IT 105', course_name: 'Database Systems' } }],
        blocked_reason: null,
        unscheduled_courses: [
          section.unscheduled_courses[0],
          { ...section.unscheduled_courses[0], id: 9, course_code: 'IT 105', course_name: 'Database Systems', pending: true },
        ],
      },
    });

    render(<CourseAdditionAction sectionId="7" semesterId={3} />);
    expect(await screen.findByRole('button', { name: 'Request Course Addition for IT 102' })).toBeTruthy();
    expect(screen.getByTitle('Course Addition under review')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Schedule Additions' })).toBeNull();
  });

  it('hides the request button for eligible courses while showing pending requests', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        ...section,
        amendments: [{ ...amendment, course_id: 9, course_snapshot: { course_code: 'IT 105', course_name: 'Database Systems' } }],
      },
    });

    render(<CourseAdditionAction sectionId="7" semesterId={3} hideRequestButton />);

    expect((await screen.findByTitle('Course Addition under review')).textContent).toContain('IT 105');
    expect(screen.queryByRole('button', { name: /Request Course Addition/i })).toBeNull();
  });
});
