import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ImportSettings } from '../../../lib/curriculumImport/types';

const { service, confirm } = vi.hoisted(() => ({
  service: { updateSettings: vi.fn() },
  confirm: vi.fn(),
}));
vi.mock('../../../services/curriculum/curriculumImportService', () => ({ curriculumImportService: service }));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ confirm }) }));

import ImportSettingsModal from './ImportSettingsModal';

const settings = (overrides: Partial<ImportSettings> = {}): ImportSettings => ({
  department_id: 1, revision: 3, lecture_minutes_per_unit: 60, laboratory_minutes_per_unit: 180,
  slot_minutes: 30, max_minutes_per_unit: 600,
  can_manage: true,
  rules: [
    { id: 1, match_kind: 'prefix', match_value: 'IT', category: 'major', sample_matches: ['IT 101', 'IT 102'] },
    { id: 2, match_kind: 'prefix', match_value: 'GEC', category: 'minor', sample_matches: [] },
  ],
  overlaps: [],
  ...overrides,
});

const saveButton = () => screen.getByRole('button', { name: 'Save settings' }) as HTMLButtonElement;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('curriculum import settings modal', () => {
  it('enters each rate in hours per unit, blocks rates off the scheduling grid, and saves minutes', async () => {
    service.updateSettings.mockResolvedValue(settings({ revision: 4 }));
    render(<ImportSettingsModal settings={settings()} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(screen.getAllByText('Hours per unit')).toHaveLength(2);
    expect(screen.queryByText('Minutes per unit')).toBeNull();
    expect(screen.getByText(/Example: 2 lecture \+ 1 lab unit = 2 hours \+ 3 hours = 5 hours a week/)).toBeDefined();
    const lecture = screen.getByLabelText('Lecture') as HTMLInputElement;
    expect(lecture.value).toBe('1');
    expect((screen.getByLabelText('Laboratory') as HTMLInputElement).value).toBe('3');

    fireEvent.change(lecture, { target: { value: '1.25' } });
    expect(screen.getByText('Use steps of 0.5 hour.')).toBeDefined();
    expect(saveButton().disabled).toBe(true);

    fireEvent.change(lecture, { target: { value: '11' } });
    expect(screen.getByText('Use 0 to 10 hours.')).toBeDefined();

    fireEvent.change(lecture, { target: { value: '' } });
    expect(screen.getByText('Use 0 to 10 hours.')).toBeDefined();

    fireEvent.change(lecture, { target: { value: '1.5' } });
    expect(screen.getByText(/Example: 2 lecture \+ 1 lab unit = 3 hours \+ 3 hours = 6 hours a week/)).toBeDefined();
    expect(screen.getAllByText("Recorded with each imported course. Scheduling uses the course's Total Hours.")).toHaveLength(2);
    expect(saveButton().disabled).toBe(false);

    fireEvent.click(saveButton());
    await waitFor(() => expect(service.updateSettings).toHaveBeenCalled());
    expect(service.updateSettings.mock.calls[0][0]).toMatchObject({ lecture_minutes_per_unit: 90, laboratory_minutes_per_unit: 180 });
  });

  it('accepts 0 hours and reads the rates against the curriculum being imported', async () => {
    service.updateSettings.mockResolvedValue(settings({ revision: 4 }));
    const { unmount } = render(<ImportSettingsModal settings={settings()} draft={{ lectureCourses: 12, labCourses: 0 }} onClose={vi.fn()} onSaved={vi.fn()} />);

    // A curriculum without laboratories is detected, and its laboratory rate can be 0.
    expect(screen.getByTestId('laboratory_minutes_per_unit-draft-note').textContent)
      .toBe('This curriculum has no laboratory units, so this rate does not affect it. Set 0 if the department has no laboratories.');
    expect(screen.queryByTestId('lecture_minutes_per_unit-draft-note')).toBeNull();
    fireEvent.change(screen.getByLabelText('Laboratory'), { target: { value: '0' } });
    expect(screen.getByText('0 hours: the laboratory of imported courses is not scheduled.')).toBeDefined();
    expect(screen.getByTestId('laboratory_minutes_per_unit-draft-note').textContent).toBe('This curriculum has no laboratory units, so this rate does not affect it.');
    expect(screen.getByText(/Example: 2 lecture \+ 1 lab unit = 2 hours \+ 0 hours = 2 hours a week/)).toBeDefined();
    expect(saveButton().disabled).toBe(false);
    fireEvent.click(saveButton());
    await waitFor(() => expect(service.updateSettings).toHaveBeenCalled());
    expect(service.updateSettings.mock.calls[0][0]).toMatchObject({ lecture_minutes_per_unit: 60, laboratory_minutes_per_unit: 0 });
    unmount();

    // With laboratory courses in the curriculum, 0 warns that their laboratory goes unscheduled.
    render(<ImportSettingsModal settings={settings()} draft={{ lectureCourses: 12, labCourses: 3 }} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.queryByTestId('laboratory_minutes_per_unit-draft-note')).toBeNull();
    fireEvent.change(screen.getByLabelText('Laboratory'), { target: { value: '0' } });
    expect(screen.getByTestId('laboratory_minutes_per_unit-draft-note').textContent).toBe('3 courses in this curriculum have laboratory units. At 0 hours their laboratory is not scheduled.');
  });

  it('adds an exact rule alongside a prefix with the same value and confirms deletion of saved rules', async () => {
    const onSaved = vi.fn();
    service.updateSettings.mockResolvedValue(settings({ revision: 4 }));
    confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<ImportSettingsModal settings={settings()} onClose={vi.fn()} onSaved={onSaved} />);

    expect(screen.getByText('Matches IT 101, IT 102')).toBeDefined();
    expect(screen.getByRole('columnheader', { name: 'Match type' })).toBeDefined();
    expect(screen.queryByText('Status')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByLabelText('Match type for rule 1')).toHaveProperty('value', 'prefix');

    fireEvent.click(screen.getByRole('button', { name: /Add rule/ }));
    expect(screen.getByText('Enter a prefix.')).toBeDefined();
    expect(saveButton().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Prefix for rule 3'), { target: { value: 'gec' } });
    expect(screen.getByText('Same as rule 2.')).toBeDefined();
    fireEvent.change(screen.getByLabelText('Match type for rule 3'), { target: { value: 'exact' } });
    expect(screen.getByLabelText('Course code for rule 3')).toHaveProperty('value', 'gec');
    fireEvent.change(screen.getByLabelText('Classification for rule 3'), { target: { value: 'minor' } });
    expect(saveButton().disabled).toBe(false);

    fireEvent.change(screen.getByLabelText('Classification for rule 2'), { target: { value: 'major' } });

    fireEvent.click(screen.getByRole('button', { name: 'Delete rule 1, IT' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('Prefix for rule 1')).toHaveProperty('value', 'IT');
    fireEvent.click(screen.getByRole('button', { name: 'Delete rule 1, IT' }));
    await waitFor(() => expect(screen.queryByText('Matches IT 101, IT 102')).toBeNull());
    expect(confirm.mock.calls[1][0]).toMatchObject({ title: 'Delete classification rule?', confirmLabel: 'Delete rule', variant: 'danger' });

    fireEvent.click(screen.getByRole('button', { name: /Add rule/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete rule 3' }));
    expect(confirm).toHaveBeenCalledTimes(2);

    fireEvent.click(saveButton());
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(service.updateSettings).toHaveBeenCalledWith({
      expected_revision: 3,
      lecture_minutes_per_unit: 60,
      laboratory_minutes_per_unit: 180,
      rules: [
        { match_kind: 'prefix', match_value: 'GEC', category: 'major' },
        { match_kind: 'exact', match_value: 'gec', category: 'minor' },
      ],
      acknowledge_overlaps: false,
    });
  });

  it('shows server validation messages against the right rule', async () => {
    service.updateSettings.mockRejectedValue({
      isAxiosError: true,
      response: { status: 422, data: { message: 'The given data was invalid.', errors: { 'rules.1.match_value': ['The prefix "GEC" is listed more than once.'] } } },
    });
    render(<ImportSettingsModal settings={settings()} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.click(saveButton());
    expect(await screen.findByText('The prefix "GEC" is listed more than once.')).toBeDefined();
    expect(screen.getByRole('alert').textContent).toBe('Check the highlighted fields.');
    expect(screen.getByLabelText('Prefix for rule 2').getAttribute('aria-invalid')).toBe('true');
  });

  it('shows a longer literal prefix taking priority before saving the rule', async () => {
    service.updateSettings.mockResolvedValue(settings({ revision: 4 }));
    render(<ImportSettingsModal settings={settings()} onClose={vi.fn()} onSaved={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: /Add rule/ }));
    fireEvent.change(screen.getByLabelText('Prefix for rule 3'), { target: { value: ' ite ' } });
    fireEvent.change(screen.getByLabelText('Classification for rule 3'), { target: { value: 'minor' } });

    expect(screen.getByText('ITE is minor, overriding prefix IT (major)')).toBeDefined();
    expect(saveButton().disabled).toBe(true);
    expect(service.updateSettings).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('checkbox', { name: /intentionally override/ }));
    fireEvent.click(saveButton());
    await waitFor(() => expect(service.updateSettings).toHaveBeenCalledWith(expect.objectContaining({
      acknowledge_overlaps: true,
      rules: expect.arrayContaining([{ match_kind: 'prefix', match_value: ' ite ', category: 'minor' }]),
    })));
  });

  it('is read-only for users who cannot manage settings', () => {
    const onClose = vi.fn();
    render(<ImportSettingsModal settings={settings({ can_manage: false })} onClose={onClose} onSaved={vi.fn()} />);
    expect(screen.getByText('Only the department Secretary or a Program Head can change these settings.')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Save settings' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add rule/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete rule/ })).toBeNull();
    expect((screen.getByLabelText('Lecture') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('Prefix for rule 1') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('Match type for rule 1') as HTMLSelectElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });
});
