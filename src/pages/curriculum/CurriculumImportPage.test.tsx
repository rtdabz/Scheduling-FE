import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { transferableAbortController } from 'node:util';
import { createMemoryRouter, Link, RouterProvider } from 'react-router-dom';
import type { ImportSettings, UnreadRegion, ValidationResult } from '../../lib/curriculumImport/types';

const { service, toast, onWorkbookRead, confirm } = vi.hoisted(() => ({
  service: { getSettings: vi.fn(), validate: vi.fn(), commit: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  onWorkbookRead: vi.fn<(file: File) => Promise<void>>(),
  confirm: vi.fn(),
}));
vi.mock('../../lib/currentUser', () => ({ fetchCurrentUser: vi.fn(async () => JSON.parse(sessionStorage.getItem('user')!)) }));
vi.mock('../../services/curriculum/curriculumImportService', () => ({ curriculumImportService: service }));
vi.mock('../../lib/api', () => ({ default: { get: vi.fn(async () => ({ data: [{ id: 7, code: 'BSIT', name: 'Information Technology', department_id: 1 }] })) } }));
vi.mock('../../context/ToastContext', () => ({
  useToast: () => ({ toast, confirm }),
}));
// The test files carry worksheet cells after the ZIP signature so the page can use the real draft reader.
vi.mock('read-excel-file/browser', () => ({
  default: async (file: File) => {
    const sheets = JSON.parse(new TextDecoder().decode(new Uint8Array(await file.arrayBuffer(), 4)));
    await onWorkbookRead(file);
    return sheets;
  },
}));
// PDF.js does not run in jsdom; the recorded TCC text items stand in for the real extraction.
vi.mock('../../lib/curriculumImport/adapters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/curriculumImport/adapters')>();
  const { extractCurriculumLayout } = await import('../../lib/curriculumImport/pdfLayout');
  const { default: fixture } = await import('../../lib/curriculumImport/__fixtures__/tcc_bsit_pdf_text.json');
  return { ...actual, extractPdf: vi.fn(async () => extractCurriculumLayout(fixture.pages as never)) };
});

import fixture from '../../lib/curriculumImport/__fixtures__/tcc_bsit_pdf_text.json';
import { extractPdf } from '../../lib/curriculumImport/adapters';
import { extractCurriculumLayout } from '../../lib/curriculumImport/pdfLayout';
import api from '../../lib/api';
import CurriculumImportPage from './CurriculumImportPage';
import { LIVE_UPDATE_EVENT } from '../../lib/liveUpdates';

const settings: ImportSettings = {
  department_id: 1, revision: 4, lecture_minutes_per_unit: 60, laboratory_minutes_per_unit: 180,
  slot_minutes: 30, max_minutes_per_unit: 600,
  can_manage: false, rules: [], overlaps: [],
};

const resolvedRow = (row_id: string, code: string, title: string, action: 'create' | 'reuse'): ValidationResult['rows'][number] => ({
  row_id, code, title, year_level: 1, semester: 1, lecture_units: 2, lab_units: 1, total_credits: 3, category: 'major',
  rule: { id: 1, match_kind: 'prefix', match_value: code.split(' ')[0], category: 'major' },
  catalog: action === 'reuse'
    ? { action, course_id: 40, course: { id: 40, code, title: 'Understanding  the self', lecture_units: 2, lab_units: 1, total_units: 3, category: 'major', status: 'active' } }
    : { action, course_id: null, course: null },
  lecture_minutes: 120, laboratory_minutes: 180, weekly_contact_minutes: 300,
});

/** A server check of the two-course workbook: a notice always; an error when not valid. */
const validation = (valid: boolean): ValidationResult => ({
  valid,
  fingerprint: valid ? 'f'.repeat(64) : 'e'.repeat(64),
  settings_revision: 4,
  settings: { lecture_minutes_per_unit: 60, laboratory_minutes_per_unit: 180 },
  metadata: { code: 'BSIT-2026', program_id: null, status: 'active' },
  counts: { errors: valid ? 0 : 1, notices: 1, warnings: 0 },
  issues: [
    ...(valid ? [] : [{ key: 'catalog_credit_mismatch:r1', code: 'catalog_credit_mismatch', severity: 'error' as const, row_id: 'r1', field: 'total_units', message: 'IT 101 already exists with other credits.' }]),
    { key: 'group_total_unreported:1-1', code: 'group_total_unreported', severity: 'notice', row_id: null, field: null, message: 'Year 1, First Semester has no printed total to cross-check.' },
  ],
  changes: [
    { row_id: 'r1', code: 'IT 101', field: 'title', original: 'Introduction to Computing', draft: null, imported: 'Intro to Computing', kind: 'correction', flags: [], formatting: false, note: null },
    { row_id: 'r2', code: 'GEC 1', field: 'title', original: 'Understanding the Self', draft: null, imported: 'Understanding  the self', kind: 'catalog', flags: [], formatting: true, note: 'Existing course reused unchanged: its catalog title is kept.' },
  ],
  rows: [resolvedRow('r1', 'IT 101', 'Intro to Computing', 'create'), resolvedRow('r2', 'GEC 1', 'Understanding the Self', 'reuse')],
  groups: [],
  totals: { calculated: { lec: 4, lab: 1, tu: 5 }, reported_sum: null, row_count: 2, populated_groups: 1 },
});

const workbookHeaders = ['Year Level', 'Term', 'Course Code', 'Course Title', 'Lec Units', 'Lab Units', 'Total Units', 'Prerequisites'];
const workbookRows = [
  ['1', 'First Semester', 'IT 101', 'Introduction to Computing', '2', '1', '3', 'none'],
  ['1', 'First Semester', 'GEC 1', 'Understanding the Self', '2', '0', '2', 'IT 101'],
];
const excelFile = (rows = workbookRows, name = 'bsit.xlsx', preamble: string[][] = []) => new File([
  new Uint8Array([0x50, 0x4b, 0x03, 0x04]),
  JSON.stringify([{ sheet: 'Curriculum', data: [...preamble, workbookHeaders, ...rows] }]),
], name);

const classificationDialog = () => screen.findByRole('dialog', { name: 'Review classification rules' });
const continueToUpload = async () => {
  fireEvent.click(within(await classificationDialog()).getByRole('button', { name: 'Continue to import' }));
  await screen.findByRole('heading', { name: 'Upload the curriculum file' });
};

// jsdom's Blob lacks arrayBuffer(); browsers provide it.
if (!Blob.prototype.arrayBuffer) {
  Blob.prototype.arrayBuffer = function arrayBuffer(this: Blob) {
    return new Promise<ArrayBuffer>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.readAsArrayBuffer(this);
    });
  };
}

beforeEach(() => {
  sessionStorage.setItem('user', JSON.stringify({ role: 'secretary', department_id: 1, permissions: ['curriculum.manage'] }));
  service.getSettings.mockResolvedValue(settings);
  confirm.mockReset().mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  vi.clearAllMocks();
});

const renderImport = () => render(<RouterProvider router={createMemoryRouter([
  { path: '*', element: <CurriculumImportPage /> },
])} />);

describe('curriculum import page', () => {
  it('keeps the draft until the user confirms leaving the import page', async () => {
    // React Router's Request comes from Node in jsdom and needs a signal from the same realm.
    vi.stubGlobal('AbortController', transferableAbortController);
    confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const router = createMemoryRouter([
      { path: '/import', element: <><Link to="/elsewhere">Open another module</Link><CurriculumImportPage /></> },
      { path: '/elsewhere', element: <h1>Other module</h1> },
    ], { initialEntries: ['/import'] });
    render(<RouterProvider router={router} />);
    await continueToUpload();
    fireEvent.change(document.getElementById('curriculum-import-file')!, { target: { files: [excelFile()] } });
    await screen.findByText('IT 101');

    await act(async () => fireEvent.click(screen.getByRole('link', { name: 'Open another module' })));
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Discard import draft?' }));
    expect(screen.getByText('IT 101')).toBeTruthy();

    fireEvent.click(screen.getByRole('link', { name: 'Open another module' }));
    expect(await screen.findByRole('heading', { name: 'Other module' })).toBeTruthy();
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('lets a Director edit a local copy of the department rules before offering the upload', async () => {
    sessionStorage.setItem('user', JSON.stringify({ role: 'director', department_id: 1, permissions: ['curriculum.manage'] }));
    service.getSettings.mockResolvedValueOnce({ ...settings, rules: [{ match_kind: 'prefix', match_value: 'GEC', category: 'minor' }] });
    renderImport();

    const dialog = await classificationDialog();
    expect(within(dialog).getByLabelText('Prefix for rule 1')).toHaveProperty('value', 'GEC');
    expect(within(dialog).getByLabelText('Classification for rule 1')).toHaveProperty('disabled', false);
    expect(within(dialog).getByRole('button', { name: 'Add rule' })).toBeDefined();
    expect(document.getElementById('curriculum-import-file')).toBeNull();
    await continueToUpload();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Upload the curriculum file' }));
    expect(service.getSettings).toHaveBeenCalledTimes(1);
  });

  it('retries loading classification rules before offering the upload', async () => {
    service.getSettings.mockRejectedValueOnce(new Error('Network failure'));
    renderImport();

    const loadingStatus = { name: 'Loading classification rules' };
    expect(screen.getByRole('status', loadingStatus)).toBeTruthy();
    const error = await screen.findByRole('alert');
    expect(screen.queryByRole('status', loadingStatus)).toBeNull();
    expect(document.getElementById('curriculum-import-file')).toBeNull();
    fireEvent.click(within(error).getByRole('button', { name: 'Retry' }));
    expect(screen.getByRole('status', loadingStatus)).toBeTruthy();
    await continueToUpload();
    expect(screen.queryByRole('status', loadingStatus)).toBeNull();
    expect(service.getSettings).toHaveBeenCalledTimes(2);
  });

  it('keeps a Program Head’s rules and rates for this draft and resets them after discard', async () => {
    sessionStorage.setItem('user', JSON.stringify({ role: 'program_head', department_id: 1, program_id: 7, permissions: ['curriculum.manage'] }));
    const editableSettings = { ...settings, can_manage: true };
    service.getSettings.mockResolvedValueOnce(editableSettings);
    renderImport();

    const dialog = await classificationDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add rule' }));
    const save = within(dialog).getByRole('button', { name: 'Save and continue' });
    expect(save).toHaveProperty('disabled', true);
    fireEvent.change(within(dialog).getByLabelText('Prefix for rule 1'), { target: { value: 'GEC' } });
    fireEvent.change(within(dialog).getByLabelText('Classification for rule 1'), { target: { value: 'minor' } });
    fireEvent.change(within(dialog).getByRole('spinbutton', { name: /lecture/i }), { target: { value: '1.5' } });
    fireEvent.click(save);

    await screen.findByRole('heading', { name: 'Upload the curriculum file' });
    fireEvent.click(screen.getByRole('button', { name: 'Import settings' }));
    expect(screen.getByLabelText('Classification for rule 1')).toHaveProperty('value', 'minor');
    expect(screen.getByLabelText('Lecture')).toHaveProperty('value', '1.5');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.change(document.getElementById('curriculum-import-file')!, { target: { files: [excelFile()] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Discard draft' }, { timeout: 5000 }));
    const fresh = await classificationDialog();
    expect(within(fresh).queryByLabelText('Classification for rule 1')).toBeNull();
    expect(within(fresh).getByLabelText('Lecture')).toHaveProperty('value', '1');
  }, 20_000);

  it.each([
    ['a full program name', [['Bachelor of Science in HospitalityManagement']], 8],
    ['a program code and major', [['Bachelor of Science in Business Administration (BsBa)'], [], ['Major in Finance']], 10],
  ] as const)('validates in the department program identified by %s', async (_description, heading, programId) => {
    vi.mocked(api.get).mockResolvedValueOnce({ data: [
      { id: 8, code: 'BSHM', name: 'Bachelor of Science in Hospitality Management', department_id: 1 },
      { id: 9, code: 'BSHM', name: 'Bachelor of Science in Hospitality Management', department_id: 2 },
      { id: 10, code: 'BSBA', name: 'Bachelor of Science in Business Administration', major: 'Finance', department_id: 1 },
      { id: 11, code: 'BSBA', name: 'Bachelor of Science in Business Administration', major: 'Marketing', department_id: 1 },
    ] });
    service.validate.mockResolvedValueOnce(validation(true));
    renderImport();
    await continueToUpload();

    const preamble = [...heading.map((line) => [...line]), ['Effective School Year 2026-2027']];
    fireEvent.change(document.getElementById('curriculum-import-file')!, {
      target: { files: [excelFile(workbookRows, 'curriculum.xlsx', preamble)] },
    });
    fireEvent.click(await screen.findByRole('button', { name: /^Curriculum details/ }, { timeout: 5000 }));
    expect(screen.getByLabelText(/^program$/i)).toHaveProperty('value', String(programId));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done editing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Import' }));
    await waitFor(() => expect(service.validate).toHaveBeenCalledWith(expect.objectContaining({
      metadata: expect.objectContaining({ program_id: programId }),
    })), { timeout: 5000 });
  }, 20_000);

  it('requires an explicit scope when the printed code and name identify multiple programs', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ data: [
      { id: 10, code: 'BSBA', name: 'Bachelor of Science in Business Administration', major: 'Finance', department_id: 1 },
      { id: 11, code: 'BSBA', name: 'Bachelor of Science in Business Administration', major: 'Marketing', department_id: 1 },
    ] });
    service.validate.mockResolvedValueOnce(validation(true));
    renderImport();
    await continueToUpload();

    fireEvent.change(document.getElementById('curriculum-import-file')!, {
      target: { files: [excelFile(workbookRows, 'curriculum.xlsx', [
        ['Bachelor of Science in Business Administration (BSBA)'], ['Effective School Year 2026-2027'],
      ])] },
    });
    await screen.findByRole('button', { name: /^Curriculum details/ }, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: 'Done editing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Import' }));
    expect(screen.getByRole('button', { name: 'Validate' })).toHaveProperty('disabled', true);
    expect(service.validate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'View issues' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open curriculum details' }));
    const program = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Program' });
    expect(program.selectedOptions[0].text).toBe('Choose a program');
    const departmentOption = within(program).getByRole<HTMLOptionElement>('option', { name: 'All programs in the department' });
    fireEvent.change(program, { target: { value: departmentOption.value } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(service.validate).toHaveBeenCalledWith(expect.objectContaining({
      metadata: expect.objectContaining({ program_id: null }),
    })), { timeout: 5000 });
  }, 20_000);

  it.each(['secretary', 'director'])('keeps a detected managed program restricted for the %s and updates after head changes', async role => {
    const user = { role, department_id: 1, permissions: ['curriculum.manage'], department_program_count: 2, can_edit_program_ids: [8] };
    sessionStorage.setItem('user', JSON.stringify(user));
    const extracted = extractCurriculumLayout(fixture.pages as never);
    vi.mocked(extractPdf).mockResolvedValueOnce({ ...extracted, rows: extracted.rows.slice(0, 2), groups: [], notes: [] });
    renderImport();
    await continueToUpload();
    fireEvent.change(document.getElementById('curriculum-import-file')!, { target: { files: [new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], 'tcc.pdf')] } });
    await screen.findByRole('button', { name: /^Curriculum details/ });
    fireEvent.click(screen.getByRole('button', { name: /^Curriculum details/ }));
    expect((screen.getByLabelText(/^program$/i) as HTMLSelectElement).value).toBe('7');
    expect((screen.getByRole('option', { name: /managed by its Program Head/ }) as HTMLOptionElement).disabled).toBe(true);
    expect((screen.getByRole('option', { name: 'Choose a program' }) as HTMLOptionElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done editing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Import' }));
    expect((screen.getByRole('button', { name: /^validate$/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(service.validate).not.toHaveBeenCalled();

    service.validate.mockResolvedValueOnce(validation(true));
    for (const ids of [[7, 8], [8], [7, 8]]) {
      sessionStorage.setItem('user', JSON.stringify({ ...user, can_edit_program_ids: ids }));
      act(() => { window.dispatchEvent(new CustomEvent(LIVE_UPDATE_EVENT, { detail: { topics: ['users'] } })); });
      await waitFor(() => expect((screen.getByRole('button', { name: /^validate$/i }) as HTMLButtonElement).disabled).toBe(!ids.includes(7)));
    }
    await waitFor(() => expect(service.validate).toHaveBeenCalledTimes(1));
    expect(service.commit).not.toHaveBeenCalled();
  }, 20_000);

  it.each([['secretary', true], ['director', false]] as const)('shows the settings for %s while imports are locked in an entirely headed department', async (role, canManage) => {
    sessionStorage.setItem('user', JSON.stringify({ role, department_id: 1, department_program_count: 2, can_edit_program_ids: [] }));
    service.getSettings.mockResolvedValueOnce({ ...settings, can_manage: canManage });
    renderImport();
    await screen.findByText('Curriculum Import is Locked');
    const dialog = await classificationDialog();
    expect(within(dialog).queryByRole('button', { name: 'Save settings' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /continue/i })).toBeNull();
    expect(within(dialog).getByText('Every program in your department has an active Program Head. Only the Program Heads can import their curricula.')).toBeTruthy();
    expect(document.getElementById('curriculum-import-file')).toBeNull();
    expect(service.validate).not.toHaveBeenCalled();
    expect(service.commit).not.toHaveBeenCalled();
  });

  it.each(['Registrar Reyes', null])('reviews the validated outcome and imports with recorded confirmer %s', async (confirmer) => {
    renderImport();
    await continueToUpload();

    const input = document.getElementById('curriculum-import-file') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [excelFile()] } });

    await screen.findByRole('button', { name: /^Curriculum details/ }, { timeout: 5000 });
    // The details start closed; the summary beside the button shows the code.
    expect(screen.queryByLabelText(/curriculum name/i)).toBeNull();
    expect(screen.getByText('Assigned automatically')).toBeDefined();
    expect(screen.getByLabelText('Code for r1')).toHaveProperty('value', 'IT 101');
    expect(screen.getByLabelText('Lecture units for r1')).toHaveProperty('value', '2');
    expect(screen.getByLabelText('Laboratory units for r1')).toHaveProperty('value', '1');
    expect(screen.getByLabelText('Total units for r1')).toHaveProperty('value', '3');
    expect(screen.queryByRole('button', { name: /^validate$/i })).toBeNull();
    fireEvent.change(screen.getByLabelText('Lecture units for r1'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Prerequisites for r2'), { target: { value: 'IT 100' } });
    expect(screen.getByText('Blank unit')).toBeDefined();
    expect(screen.getByText('Document: 2 / 1 / 3')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Open IT 101' }));
    expect(screen.getByRole('dialog', { name: 'Edit course IT 101' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    // Configure shows the category controls. The course fields remain in Edit table.
    fireEvent.click(screen.getByRole('button', { name: 'Done editing' }));
    const configure = screen.getByRole('region', { name: 'Configure categories and class time' });
    expect(screen.queryByRole('button', { name: /^validate$/i })).toBeNull();
    expect(within(configure).queryByRole('button', { name: 'Edit table' })).toBeNull();
    expect(within(configure).queryByRole('button', { name: 'Done editing' })).toBeNull();
    expect(screen.queryByLabelText('Code for r1')).toBeNull();
    expect(within(configure).queryByRole('combobox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit course IT 101' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByLabelText('Lecture units for r1')).toHaveProperty('value', '');
    expect(screen.getByLabelText('Prerequisites for r2')).toHaveProperty('value', 'IT 100');
    fireEvent.change(screen.getByLabelText('Lecture units for r1'), { target: { value: '2' } });
    expect(screen.queryByText('Blank unit')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Curriculum details/ }));
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Program' }).selectedOptions[0].text).toBe('All programs in the department');
    fireEvent.change(screen.getByLabelText(/curriculum name/i), { target: { value: 'BSIT 2026' } });
    fireEvent.change(screen.getByLabelText(/effective school year/i), { target: { value: '2026-2027' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    expect(screen.getByRole('button', { name: /Edit table/ }).getAttribute('aria-current')).toBe('step');
    expect(screen.getByRole('button', { name: /Upload & extract.*completed/ })).toBeDefined();
    let finishCheck!: (result: ValidationResult) => void;
    service.validate.mockReturnValueOnce(new Promise<ValidationResult>((resolve) => { finishCheck = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: /Import\s*Review and confirm/ }));
    const termRail = screen.getByRole('navigation', { name: 'Curriculum terms' });
    expect(within(termRail).getByText('5 units')).toBeDefined();
    const counts = () => screen.getByTestId('issue-badges').textContent;
    await waitFor(() => expect(counts()).toBe('Checking draft…'));
    expect(screen.getByRole('button', { name: 'Confirm and import' })).toHaveProperty('disabled', true);
    await act(async () => { finishCheck(validation(false)); });
    await waitFor(() => expect(counts()).toBe('1 error1 notice'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Import is blocked: 1 error to correct.')).toBeDefined();
    const confirm = () => screen.getByRole('button', { name: 'Confirm and import' }) as HTMLButtonElement;
    expect(confirm().disabled).toBe(true);
    expect(confirm().getAttribute('aria-describedby')).toBe('import-blocker');
    expect(service.validate.mock.calls[0][0]).not.toHaveProperty('acknowledgements');
    expect(service.validate.mock.calls[0][0]).not.toHaveProperty('confirmed');
    expect(service.validate.mock.calls[0][0].metadata).not.toHaveProperty('code');
    const sentRows = service.validate.mock.calls[0][0].rows;
    expect(sentRows.map((row: { code: string; semester: number }) => [row.code, row.semester])).toEqual([['IT 101', 1], ['GEC 1', 1]]);
    expect(sentRows.map((row: { prerequisites: string | null }) => row.prerequisites)).toEqual(['none', 'IT 100']);

    // Notices are listed for the review; nothing asks for a reason or a per-item approval.
    fireEvent.click(screen.getByRole('button', { name: 'View issues' }));
    const results = screen.getByRole('dialog', { name: 'Validation results' });
    expect(results.textContent).toContain('Shown in the review');
    expect(results.textContent).not.toMatch(/reason|have a reason|accept/i);
    expect(results.querySelectorAll('input, [type="checkbox"]')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    service.validate.mockResolvedValueOnce(validation(true));
    fireEvent.click(screen.getByRole('button', { name: /^validate$/i }));
    await waitFor(() => expect(confirm().disabled).toBe(false));
    expect(counts()).toBe('1 noticeReady to review');
    expect(screen.queryByText(/Import is blocked/)).toBeNull();

    // The review is generated from the server's result: what is created, reused, changed, and noticed.
    expect(screen.getByRole('heading', { name: 'Review and import' })).toBeDefined();
    expect(screen.getByLabelText('Assigned internal code').textContent).toBe('BSIT-2026');
    // The page keeps a compact overview; the full summary and course list open in one wide dialog.
    expect(screen.queryByRole('region', { name: 'Courses' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /View all courses and summary/ }));
    const summary = screen.getByRole('dialog', { name: 'Import summary' });
    expect(within(summary).getByText('Status after import').nextElementSibling?.textContent).toBe('active');
    const courses = screen.getByRole('region', { name: 'Courses' });
    expect(courses.textContent).toContain('2 courses: 1 new, 1 existing course reused unchanged');
    const list = screen.getByRole('table', { name: 'Courses in this import' });
    expect(list.querySelectorAll('tbody tr th[scope="row"]')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /^New\s*1$/ }));
    expect(list.querySelectorAll('tbody tr th[scope="row"]')).toHaveLength(1);
    expect(summary.textContent).toContain('Categories and class time');
    const table = screen.getByRole('table', { name: 'Changes from the document' });
    expect(Array.from(table.querySelectorAll('tbody tr'), (row) => Array.from(row.children, (cell) => cell.textContent?.replace(/^(Course|Field|Original|Will be imported):/, '')))).toEqual([
      ['IT 101', 'Title', 'Introduction to Computing', 'Intro to Computing'],
    ]);
    // A reused course's catalog title is kept, and a spacing-only difference sits under Information.
    const information = screen.getByRole('table', { name: 'Formatting-only differences' });
    expect(information.textContent).toContain('Existing course reused unchanged: its catalog title is kept.');
    expect(screen.getByRole('region', { name: 'Notices (1)' }).textContent).toContain('no printed total');
    expect(screen.queryByPlaceholderText(/reason/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    // An edit after validation makes the review out of date and blocks the confirmation.
    fireEvent.click(screen.getByRole('button', { name: /Edit table/ }));
    const courseTitle = screen.getByLabelText('Title for r1');
    courseTitle.focus();
    fireEvent.change(courseTitle, { target: { value: 'Intro to Computing' } });
    expect(document.activeElement).toBe(courseTitle);
    service.validate.mockResolvedValueOnce(validation(true));
    fireEvent.click(screen.getByRole('button', { name: /Import\s*Review and confirm/ }));
    expect(confirm().disabled).toBe(true);
    expect(screen.queryByRole('table', { name: 'Changes from the document' })).toBeNull();
    await waitFor(() => expect(confirm().disabled).toBe(false));

    service.commit.mockResolvedValueOnce({
      curriculum: { id: 12, name: 'BSIT 2026', code: 'BSIT-2026', cmo_number: null, cmo_series: null, program_id: null, effective_school_year: '2026-2027', status: 'active' },
      import_id: 3, created_count: 2, reused_count: 0, rows: [], groups: [],
      totals: { calculated: { lec: 4, lab: 1, tu: 5 }, reported_sum: null, row_count: 2, populated_groups: 1 },
      confirmation: { user_id: 5, user_name: confirmer, confirmed_at: '2026-11-03T08:00:00+08:00', fingerprint: 'f'.repeat(64) },
      changes: validation(true).changes, notices: [], replayed: false,
    });
    fireEvent.click(confirm());
    await screen.findByText('Curriculum imported');
    expect(within(screen.getByRole('region', { name: 'Curriculum imported' })).getByText('active')).toBeDefined();
    expect(screen.getByText(new RegExp(`Confirmed by ${confirmer ?? 'Actor unavailable'}`))).toBeDefined();
    expect(screen.queryByText(/Confirmed by you/)).toBeNull();
    expect(screen.queryByText(/Reasons recorded/)).toBeNull();

    const committed = service.commit.mock.calls[0][0];
    expect(committed).toMatchObject({ fingerprint: 'f'.repeat(64), expected_settings_revision: 4, confirmed: true, source: { format: 'xlsx', filename: 'bsit.xlsx' } });
    expect(committed.draft_settings).toEqual(service.validate.mock.lastCall?.[0].draft_settings);
    expect(committed.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ row_id: 'r1', title: 'Intro to Computing', source: expect.objectContaining({ title: 'Introduction to Computing' }) }),
      expect.objectContaining({ row_id: 'r2', prerequisites: 'IT 100' }),
    ]));
    expect(committed).not.toHaveProperty('acknowledgements');
    expect(committed.request_key).toMatch(/^[A-Za-z0-9-]{8,}$/);
    expect(committed.source.sha256).toMatch(/^[a-f0-9]{64}$/);
  // Drives the whole four-step flow; under a full parallel run it can exceed the default 5 s.
  }, 20_000);

  it('edits the 59-course PDF in Edit table and validates the whole draft', async () => {
    // jsdom lacks the layout APIs issue navigation uses in browsers.
    Element.prototype.scrollIntoView = vi.fn();
    window.matchMedia ??= vi.fn(() => ({ matches: false })) as never;
    globalThis.CSS ??= { escape: (value: string) => value } as never;
    renderImport();
    await continueToUpload();
    const input = document.getElementById('curriculum-import-file') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], 'tcc.pdf')] } });

    const firstYear = await screen.findByRole('button', { name: /^Jump to First Year: 12 courses/ });
    const rowIds = () => [...document.querySelectorAll('[data-row-id]')].map((row) => row.getAttribute('data-row-id'));
    const term = (year: number, semester: number) => document.getElementById(`import-sheet-term-${year}-${semester}`);
    const termRows = (year: number, semester: number) => term(year, semester)!.querySelectorAll('[data-row-id]').length;

    // Every course is on the page at once; there is no term picker or view-all toggle.
    expect(rowIds()).toHaveLength(59);
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByLabelText('Semester')).toBeNull();
    expect(screen.queryByRole('button', { name: /View all courses/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Jump to unassigned/ })).toBeNull();
    expect(['First Year', 'Second Year', 'Third Year', 'Fourth Year'].map((name) => screen.getByRole('heading', { name, level: 3 }).id))
      .toEqual([1, 2, 3, 4].map((year) => `import-sheet-year-${year}-heading`));
    expect(screen.getByText('CMO-25-2015')).toBeDefined();
    expect(screen.getByText('Proposed')).toBeDefined();

    // Each term has a full-width editor, including summer where the document has one.
    expect([termRows(1, 1), termRows(1, 2), termRows(4, 1), termRows(4, 2)]).toEqual([6, 6, 5, 1]);
    expect(term(1, 1)!.parentElement).toBe(term(1, 2)!.parentElement);
    expect(term(1, 1)!.parentElement!.className).not.toContain('lg:grid-cols-2');
    expect(term(2, 3)!.parentElement!.id).toBe('import-sheet-year-2');
    expect(term(3, 3)!.parentElement!.id).toBe('import-sheet-year-3');
    expect([term(1, 3), term(4, 3)]).toEqual([null, null]);
    expect(within(term(2, 3)!).getByRole('heading', { name: 'Summer' })).toBeDefined();

    // Third Year, Second Semester keeps the printed-versus-calculated discrepancy visible.
    expect(termRows(3, 2)).toBe(10);
    expect(term(3, 2)!.textContent).toContain('30 units');
    expect(term(3, 2)!.textContent).toMatch(/printed \S+ \/ \S+ \/ 27, differs/);

    // The year buttons jump to their section; arrows, Home and End move between them.
    fireEvent.click(screen.getByRole('button', { name: /^Jump to Third Year/ }));
    expect(document.activeElement?.id).toBe('import-sheet-year-3');
    firstYear.focus();
    fireEvent.keyDown(firstYear, { key: 'ArrowRight' });
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Jump to Second Year: 19 courses/);
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Jump to Fourth Year/);
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(document.activeElement).toBe(firstYear);

    const edited = term(3, 2)!.querySelector('[data-row-id]')!.getAttribute('data-row-id')!;
    const codeInput = screen.getByLabelText(`Code for ${edited}`) as HTMLInputElement;
    const original = codeInput.value;
    codeInput.focus();
    fireEvent.change(codeInput, { target: { value: 'IT 999' } });
    expect(document.activeElement).toBe(codeInput);
    const suggestion = screen.getByRole('button', { name: 'Use PATH FIT 2' });
    const misread = suggestion.closest('tr')!;
    expect(misread.className).toContain('bg-amber-100');
    expect(misread.textContent).toContain('Code looks misread');
    fireEvent.click(suggestion);
    expect(misread.querySelector('input')!.value).toBe('PATH FIT 2');
    expect(misread.className).not.toContain('bg-amber-100');

    // Configure lays out every course the same way, with no term picker.
    fireEvent.click(screen.getByRole('button', { name: 'Done editing' }));
    expect(rowIds()).toHaveLength(59);
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByLabelText('Semester')).toBeNull();
    expect(term(1, 1)!.parentElement).toBe(term(1, 2)!.parentElement);
    expect(term(1, 1)!.parentElement!.className).toContain('lg:grid-cols-2');
    expect(term(2, 3)!.parentElement!.id).toBe('import-sheet-year-2');
    expect(screen.getByRole('button', { name: 'Edit course IT 999' })).toBeDefined();

    // Every course is scheduled weekly from its units; a block of hours in a title asks for nothing more.
    expect(screen.queryByRole('columnheader', { name: 'Scheduled as' })).toBeNull();
    expect(screen.queryByLabelText(/^Scheduling basis for/)).toBeNull();
    const practicum = screen.getByRole('button', { name: /^Edit course Prac 101/ }).closest('tr')!;
    expect(practicum.textContent).toContain('6 h');
    fireEvent.click(screen.getByRole('button', { name: /^Edit course Prac 101/ }));
    expect(screen.queryByLabelText('Scheduled as')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    // An error on another term is reachable from the whole-draft summary.
    const issueRow = 'r7';
    service.validate.mockResolvedValueOnce({
      ...validation(false),
      metadata: { code: 'CMO-25-2015-2', program_id: null, status: 'active' },
      counts: { errors: 1, notices: 0, warnings: 0 },
      issues: [{ key: `catalog:${issueRow}`, code: 'catalog_mismatch', severity: 'error', row_id: issueRow, field: 'code', message: 'The catalog has this code with other units.' }],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Import' }));
    await screen.findByLabelText('Assigned internal code');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('CMO-25-2015-2')).toBeDefined();
    const sent = service.validate.mock.calls[0][0];
    expect(sent.rows).toHaveLength(59);
    expect(sent.rows.find((row: { row_id: string }) => row.row_id === edited)).toMatchObject({ code: 'IT 999', source: { code: original } });
    expect(screen.getByRole('button', { name: /^Jump to First Year: 12 courses, 1 with errors/ })).toBeDefined();

    expect(screen.getByTestId('issue-counts').textContent).toBe('1 error');
    fireEvent.click(screen.getByRole('button', { name: /^Validation results/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Show course' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    // The issue opens the edit table and takes the user to its course.
    expect(screen.getByRole('heading', { name: 'Edit the extracted curriculum' })).toBeDefined();
    expect(term(1, 2)!.querySelector(`[data-row-id="${issueRow}"]`)).not.toBeNull();
    expect(screen.getByRole('button', { name: /^Jump to First Year: 12 courses, 1 with errors/ })).toBeDefined();
    await waitFor(() => expect(document.activeElement?.closest('[data-row-id]')?.getAttribute('data-row-id')).toBe(issueRow));
    // The course it leads to is highlighted so it stands out among its term's rows.
    expect(document.querySelector(`[data-row-id="${issueRow}"]`)!.getAttribute('data-highlight')).toBe('true');
    // The validation error stays marked on its row, with its message, after the highlight fades.
    expect(document.querySelector(`[data-row-id="${issueRow}"]`)!.className).toContain('bg-red-50');
    expect(document.querySelector(`[data-row-id="${issueRow}"]`)!.textContent).toContain('The catalog has this code with other units.');

    // A metadata edit after the check drops the confirmed code back to a proposal.
    fireEvent.click(screen.getByRole('button', { name: /^Curriculum details/ }));
    expect(screen.getByLabelText('Internal code').textContent).toBe('CMO-25-2015-2');
    expect(screen.getByText('Checked')).toBeDefined();
    fireEvent.change(screen.getByLabelText('CMO number'), { target: { value: '26' } });
    expect(screen.getByLabelText('Internal code').textContent).toBe('CMO-26-2015');
    expect(screen.queryByText('Checked')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    // The corrected code shows on the sheet with the document's code kept beside it.
    expect(screen.getByLabelText(`Code for ${edited}`)).toHaveProperty('value', 'IT 999');
    expect(within(document.querySelector(`[data-row-id="${edited}"]`)!).getByText(`Document: ${original}`)).toBeDefined();
  // This exercise renders and edits all 59 courses across multiple steps.
  }, 75_000);

  it('keeps unassigned and moved courses reachable and pairs the CMO fields', async () => {
    renderImport();
    await continueToUpload();
    const rows = [
      ['1', 'First Semester', 'IT 101', 'Introduction to Computing', '2', '1', '3', 'none'],
      ['1', 'First Semester', 'GEC 1', 'Understanding the Self', '2', '0', '2', ''],
      ['1', 'Second Semester', 'IT 102', 'Programming', '2', '1', '3', 'IT 101'],
      ['', 'First Semester', 'IT 103', 'Orphan Course', '3', '0', '3', ''],
    ];
    const input = document.getElementById('curriculum-import-file') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [excelFile(rows, 'mixed.xlsx')] } });

    await screen.findByRole('button', { name: /^Jump to First Year: 3 courses/ });
    const rowIds = () => [...document.querySelectorAll('[data-row-id]')].map((row) => row.getAttribute('data-row-id'));
    // Courses without a year or term lead the sheet, ahead of the terms.
    expect(rowIds()).toEqual(['r4', 'r1', 'r2', 'r3']);
    expect(screen.getByRole('button', { name: /^Jump to unassigned courses: 1 course without/ })).toBeDefined();
    const unassigned = document.getElementById('import-sheet-unassigned')!;
    expect(within(unassigned).getByRole('heading', { name: /^Unassigned courses/ })).toBeDefined();
    expect(within(unassigned).getByLabelText('Year for r4')).toHaveProperty('value', '');

    // Placing a course directly in the edit table moves it to the selected term.
    fireEvent.change(screen.getByLabelText('Year for r4'), { target: { value: '2' } });
    expect(document.getElementById('import-sheet-unassigned')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Jump to unassigned/ })).toBeNull();
    expect(document.getElementById('import-sheet-term-2-1')!.querySelector('[data-row-id="r4"]')).not.toBeNull();
    fireEvent.change(screen.getByLabelText('Term for r1'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Term for r2'), { target: { value: '2' } });
    expect(document.getElementById('import-sheet-term-1-1')).toBeNull();
    // The workbook has no separate term list, so an emptied term disappears from the sheet.
    expect(document.getElementById('import-sheet-term-1-1')).toBeNull();
    expect([...document.getElementById('import-sheet-term-1-2')!.querySelectorAll('[data-row-id]')].map((row) => row.getAttribute('data-row-id'))).toEqual(['r1', 'r2', 'r3']);
    expect(document.getElementById('import-sheet-term-2-1')!.querySelector('[data-row-id="r4"]')).not.toBeNull();

    // Missing required details are flagged outside the closed dialog; Fix opens it at the field.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: /Needs correction/ })).toBeDefined();
    fireEvent.click(screen.getAllByRole('button', { name: 'Fix' })[0]);
    expect(screen.getByRole('dialog', { name: 'Curriculum details' })).toBeDefined();
    expect(document.activeElement?.id).toBe('import-details-name');
    expect(document.activeElement?.getAttribute('aria-describedby')).toBe('import-details-name-error');
    fireEvent.change(screen.getByLabelText(/curriculum name/i), { target: { value: 'BSIT 2026' } });
    fireEvent.change(screen.getByLabelText(/effective school year/i), { target: { value: '2026-2027' } });
    expect(screen.getByLabelText('Internal code').textContent).toBe('Assigned automatically');
    expect(screen.queryByRole('button', { name: /Needs correction/ })).toBeNull();

    // Half a CMO is an error; Escape closes without losing anything, and Fix returns to the missing field.
    fireEvent.change(screen.getByLabelText('CMO number'), { target: { value: '25' } });
    expect(document.getElementById('import-details-cmo_series-error')?.textContent).toBe('Enter the CMO series too, or clear both CMO fields.');
    expect(screen.getByLabelText('Series').getAttribute('aria-invalid')).toBe('true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: /Needs correction/ })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }));
    expect(document.activeElement?.id).toBe('import-details-cmo_series');
    expect((screen.getByLabelText('CMO number') as HTMLInputElement).value).toBe('25');
    expect((screen.getByLabelText(/curriculum name/i) as HTMLInputElement).value).toBe('BSIT 2026');
    fireEvent.change(screen.getByLabelText('Series'), { target: { value: '2015' } });
    expect(screen.getByLabelText('Internal code').textContent).toBe('CMO-25-2015');

    // The close button and the overlay keep edits too, and focus returns to the opener.
    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));
    expect(screen.queryByRole('button', { name: /Needs correction/ })).toBeNull();
    expect(screen.getByText('CMO-25-2015')).toBeDefined();
    const opener = screen.getByRole('button', { name: /^Curriculum details/ });
    opener.focus();
    fireEvent.click(opener);
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement!);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
    fireEvent.click(opener);
    expect((screen.getByLabelText('Series') as HTMLInputElement).value).toBe('2015');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(document.activeElement).toBe(opener);
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  }, 20_000);

  it('configures every term on one sheet: rule or manual categories, filters, and bulk edits on visible rows', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    window.matchMedia ??= vi.fn(() => ({ matches: false })) as never;
    globalThis.CSS ??= { escape: (value: string) => value } as never;
    service.getSettings.mockResolvedValueOnce({ ...settings, rules: [
      { match_kind: 'prefix', match_value: 'IT', category: 'major' },
      { match_kind: 'exact', match_value: 'GEC 1', category: 'minor' },
    ] });
    renderImport();
    await continueToUpload();
    const rows = [
      ['1', 'First Semester', 'IT 101', 'Introduction to Computing', '2', '1', '3', ''],
      ['1', 'First Semester', 'GEC 1', 'Understanding the Self', '3', '0', '3', ''],
      ['1', 'First Semester', 'NSTP 1', 'Civic Welfare Training', '3', '0', '3', ''],
      ['1', 'Second Semester', 'IT 102', 'Computer Programming', '2', '1', '3', 'IT 101'],
    ];
    const input = document.getElementById('curriculum-import-file') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [excelFile(rows, 'configure.xlsx')] } });
    await screen.findByRole('button', { name: /^Jump to First Year: 4 courses/ }, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: /^Curriculum details/ }));
    fireEvent.change(screen.getByLabelText(/curriculum name/i), { target: { value: 'BSIT 2026' } });
    fireEvent.change(screen.getByLabelText(/effective school year/i), { target: { value: '2026-2027' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    const rowIds = () => [...document.querySelectorAll('[data-row-id]')].map((row) => row.getAttribute('data-row-id'));
    const editCourse = (code: string) => screen.getByRole('button', { name: `Edit course ${code}` });
    const categoryCell = (code: string) => editCourse(code).closest('td')!;
    const category = (code: string) => within(categoryCell(code)).queryByText(/^(major|minor)$/i)?.textContent;
    const source = (code: string) => categoryCell(code).lastElementChild?.textContent;
    const resolvedRow = (row_id: string, code: string, semesterValue: 1 | 2, rule: 'major' | 'minor' | null) => ({
      row_id, code, title: code, year_level: 1, semester: semesterValue, lecture_units: 2, lab_units: 1, total_credits: 3, category: null,
      rule: rule && (code === 'GEC 1'
        ? { id: 2, match_kind: 'exact' as const, match_value: code, category: rule }
        : { id: 1, match_kind: 'prefix' as const, match_value: code.split(' ')[0], category: rule }),
      catalog: { action: 'create' as const, course_id: null, course: null },
      lecture_minutes: 120, laboratory_minutes: 180, weekly_contact_minutes: 300,
    });
    service.validate.mockResolvedValueOnce({
      ...validation(false),
      counts: { errors: 1, notices: 0, warnings: 0 },
      issues: [{ key: 'unclassified:r3', code: 'unclassified', severity: 'error', row_id: 'r3', field: 'category', message: 'NSTP 1 matches no classification rule.' }],
      rows: [resolvedRow('r1', 'IT 101', 1, 'major'), resolvedRow('r2', 'GEC 1', 1, 'minor'), resolvedRow('r3', 'NSTP 1', 1, null), resolvedRow('r4', 'IT 102', 2, 'major')],
    });

    // Every term is on one sheet and shows classifications before server validation.
    fireEvent.click(screen.getByRole('button', { name: 'Done editing' }));
    expect(screen.getByRole('heading', { name: 'Configure categories and class time' })).toBeDefined();
    expect(screen.queryByLabelText('Semester')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Curriculum terms' })).toBeNull();
    expect(rowIds()).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(service.validate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^All\s*4$/ })).toBeDefined();
    expect(screen.getByRole('button', { name: /^By rule\s*3$/ })).toBeDefined();
    expect(screen.getByRole('button', { name: /^Needs category\s*1$/ })).toBeDefined();
    // The table shows the category from the rule alongside Edit.
    expect(category('IT 101')).toBe('Major');
    expect(category('GEC 1')).toBe('Minor');
    expect([source('IT 101'), source('GEC 1'), source('NSTP 1')]).toEqual(['By rule · IT', 'By rule · Exact code GEC 1', 'Needs category']);
    expect(document.querySelector('[data-row-id="r1"]')?.textContent).toContain('5 h');
    expect(document.querySelector('[data-row-id="r1"]')?.textContent).toContain('2 h lec, 3 h lab');
    expect(document.querySelector('[data-row-id="r1"]')?.textContent).not.toContain('existing course');

    // A classification issue opens its course in Configure, clears the filter, and focuses its category.
    fireEvent.click(screen.getByRole('button', { name: /^By rule/ }));
    expect(rowIds()).toEqual(['r1', 'r2', 'r4']);
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Import' }));
    await waitFor(() => expect(screen.getByTestId('issue-badges').textContent).toBe('1 error'));
    fireEvent.click(screen.getByRole('button', { name: 'Validation results: 1 error' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show course' }));
    expect(screen.getByRole('heading', { name: 'Configure categories and class time' })).toBeDefined();
    expect(screen.getByRole('button', { name: /^All/ }).getAttribute('aria-pressed')).toBe('true');
    const issueCourse = await screen.findByRole('dialog', { name: 'Edit course NSTP 1' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(document.activeElement).toBe(within(issueCourse).getByRole('button', { name: 'Major', pressed: false }));
    expect(document.querySelector('[data-row-id="r3"]')!.getAttribute('data-highlight')).toBe('true');
    expect(document.querySelector('[data-row-id="r3"]')!.className).toContain('bg-red-50');
    expect(document.querySelector('[data-row-id="r1"]')!.className).not.toContain('bg-red-50');
    expect(document.querySelector('[data-row-id="r1"]')!.hasAttribute('data-highlight')).toBe(false);
    fireEvent.click(within(issueCourse).getByRole('button', { name: 'Done' }));
    expect(document.activeElement).toBe(editCourse('NSTP 1'));

    // A filter hides terms with nothing to show; select all and bulk actions reach only the visible rows.
    fireEvent.click(screen.getByRole('button', { name: /^Needs category/ }));
    expect(rowIds()).toEqual(['r3']);
    expect(document.getElementById('import-sheet-term-1-2')).toBeNull();
    fireEvent.click(screen.getByLabelText('Select all courses in this view'));
    expect(screen.getByText('1 selected')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Major' }));
    // The edit makes the check stale; the active filter stays visible rather than silently hiding rows.
    expect(screen.getByRole('button', { name: /^Needs category\s*0$/ }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /^All/ }));
    expect([category('NSTP 1'), category('IT 101'), category('GEC 1')]).toEqual(['Major', 'Major', 'Minor']);
    expect(source('NSTP 1')).toBe('Set manually');

    // A hand-picked category that disagrees with the rule says so; untouched courses keep the rule.
    fireEvent.click(editCourse('GEC 1'));
    const courseEditor = screen.getByRole('dialog', { name: 'Edit course GEC 1' });
    expect(within(courseEditor).getByLabelText('Course title')).toHaveProperty('value', 'Understanding the Self');
    const categoryButtons = within(within(courseEditor).getByRole('group', { name: 'Category' }));
    expect(categoryButtons.getByRole('button', { name: 'Minor', pressed: true })).toBeDefined();
    fireEvent.click(categoryButtons.getByRole('button', { name: 'Major', pressed: false }));
    expect(categoryButtons.getByRole('button', { name: 'Major', pressed: true })).toBeDefined();
    fireEvent.click(within(courseEditor).getByRole('button', { name: 'Done' }));
    expect(source('GEC 1')).toBe('Overrides Minor rule');
    expect(source('IT 101')).toBe('By rule · IT');

    // Selections never survive a change of filter or step; a term's own box selects only that term.
    fireEvent.click(screen.getByLabelText('Select IT 101'));
    expect(screen.getByText('1 selected')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /^Override/ }));
    expect(screen.getByText('Select courses to set their category together.')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /^All/ }));
    fireEvent.click(screen.getByLabelText('Select all courses in First Year, Second Semester'));
    expect(screen.getByText('1 selected')).toBeDefined();
    expect((screen.getByLabelText('Select IT 102') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done editing' }));
    expect(screen.getByText('Select courses to set their category together.')).toBeDefined();
    expect([category('GEC 1'), category('NSTP 1')]).toEqual(['Major', 'Major']);

    // Validation sends every row with its category and never replaces a hand-picked one.
    service.validate.mockResolvedValueOnce(validation(true));
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Import' }));
    await waitFor(() => expect(service.validate).toHaveBeenCalledTimes(2));
    const sent = service.validate.mock.calls[1][0].rows.map((row: { row_id: string; category: string | null }) => [row.row_id, row.category]);
    expect(sent).toEqual([['r1', null], ['r2', 'major'], ['r3', 'major'], ['r4', null]]);
    await waitFor(() => expect(screen.getByTestId('issue-badges').textContent).toContain('Ready to review'));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect([category('GEC 1'), category('NSTP 1'), category('IT 101')]).toEqual(['Major', 'Major', 'Major']);
  }, 20_000);

  it('opens hours directly from a Configure row and sends custom rates for that course', async () => {
    renderImport();
    await continueToUpload();
    const rows = [
      ['1', 'First Semester', 'IT 101', 'Introduction to Computing', '2', '1', '3', ''],
      ['1', 'First Semester', 'GEC 1', 'Understanding the Self', '3', '0', '3', ''],
    ];
    const input = document.getElementById('curriculum-import-file') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [excelFile(rows, 'hours.xlsx')] } });
    await screen.findByRole('button', { name: /^Curriculum details/ }, { timeout: 5000 });
    expect(screen.queryByRole('button', { name: /^Edit hours per unit/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done editing' }));

    // Department rates: 1 h a lecture unit, 3 h a laboratory unit.
    fireEvent.click(screen.getByRole('button', { name: 'Edit hours per unit for IT 101: 5 h a week' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit Hours per Unit' });
    expect((within(dialog).getByLabelText('Lecture') as HTMLInputElement).value).toBe('1');
    expect((within(dialog).getByLabelText('Laboratory') as HTMLInputElement).value).toBe('3');
    expect((within(dialog).getByRole('button', { name: 'Apply hours' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Lecture'), { target: { value: '0.75' } });
    expect(within(dialog).getByText('Use steps of 0.5 hour.')).toBeDefined();
    fireEvent.change(within(dialog).getByLabelText('Lecture'), { target: { value: '-1' } });
    expect(within(dialog).getByText('Use 0 to 10 hours.')).toBeDefined();
    // 0 is allowed: that component gets no class time.
    fireEvent.change(within(dialog).getByLabelText('Laboratory'), { target: { value: '0' } });
    expect(within(dialog).getByText('0 hours: the laboratory is not scheduled.')).toBeDefined();
    fireEvent.change(within(dialog).getByLabelText('Laboratory'), { target: { value: '3' } });
    fireEvent.change(within(dialog).getByLabelText('Lecture'), { target: { value: '1.5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply hours' }));

    // 2 × 1.5 h + 1 × 3 h; the other course keeps the department rates.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit hours per unit for IT 101: 6 h a week, custom' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Edit hours per unit for GEC 1: 3 h a week' })).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: /^Curriculum details/ }));
    fireEvent.change(screen.getByLabelText(/curriculum name/i), { target: { value: 'BSIT 2026' } });
    fireEvent.change(screen.getByLabelText(/effective school year/i), { target: { value: '2026-2027' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    service.validate.mockResolvedValueOnce(validation(true));
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Import' }));
    await waitFor(() => expect(service.validate).toHaveBeenCalledTimes(1));
    const [sentIt, sentGec] = service.validate.mock.calls[0][0].rows;
    expect([sentIt.lecture_minutes_per_unit, sentIt.laboratory_minutes_per_unit]).toEqual([90, 180]);
    expect('lecture_minutes_per_unit' in sentGec).toBe(false);

    // Back to the department default clears the custom rates.
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: /^Edit hours per unit for IT 101/ }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Edit Hours per Unit' })).getByRole('button', { name: 'Use import default' }));
    expect(screen.getByRole('button', { name: 'Edit hours per unit for IT 101: 5 h a week' })).toBeDefined();
  }, 20_000);

  it('locks a program head to their program, with the details reachable from Configure', async () => {
    sessionStorage.setItem('user', JSON.stringify({ role: 'program_head', department_id: 1, program_id: 7, permissions: ['curriculum.manage'] }));
    renderImport();
    await continueToUpload();
    const input = document.getElementById('curriculum-import-file') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [excelFile()] } });
    await screen.findByRole('button', { name: /^Curriculum details/ }, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: 'Done editing' }));
    expect(screen.getByRole('heading', { name: 'Configure categories and class time' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /^Curriculum details/ }));
    const programSelect = screen.getByLabelText(/^program$/i) as HTMLSelectElement;
    expect(programSelect.value).toBe('7');
    expect(programSelect.disabled).toBe(true);
    expect(screen.getByText('Program heads import into their own program.')).toBeDefined();
  }, 20_000);

  it('lists local problems in Step 4 and checks the draft after the corrections are closed', async () => {
    renderImport();
    await continueToUpload();
    const input = document.getElementById('curriculum-import-file') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [excelFile()] } });
    await screen.findByRole('button', { name: /^Validation results/ }, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: /Import\s*Review and confirm/ }));

    // Browser-found problems are counted once and never presented as a server check.
    const counts = () => screen.getByTestId('issue-badges').textContent;
    expect(counts()).toBe('2 errorsfound in your browser, not validated');
    expect(service.validate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^Validation results/ }));
    expect(screen.getByText('Not validated. The draft problems below were found in your browser.')).toBeDefined();
    expect(screen.getByRole('heading', { name: /Draft problems/ })).toBeDefined();
    expect(screen.queryByText('No issues found.')).toBeNull();

    // Metadata problems hand off to the details dialog: one dialog at a time, focus on the field.
    fireEvent.click(screen.getAllByRole('button', { name: 'Open curriculum details' })[0]);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: 'Curriculum details' })).toBeDefined();
    expect(document.activeElement?.id).toBe('import-details-name');
    fireEvent.change(screen.getByLabelText(/curriculum name/i), { target: { value: 'BSIT 2026' } });
    fireEvent.change(screen.getByLabelText(/effective school year/i), { target: { value: '2026-2027' } });
    expect(service.validate).not.toHaveBeenCalled();

    // A term-level review without a course still leads somewhere: its term.
    service.validate.mockResolvedValueOnce({
      ...validation(false),
      issues: [{ key: 'group_total_unreported:1-1', code: 'group_total_unreported', severity: 'notice', row_id: null, field: null, message: 'Year 1, First Semester has no printed total to cross-check.' }],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(counts()).toBe('1 noticeReady to review'));
    expect(service.validate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /^Validation results/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Show term' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Edit the extracted curriculum' })).toBeDefined();
    await waitFor(() => expect(document.activeElement?.id).toBe('import-sheet-term-1-1'));
    expect(document.getElementById('import-sheet-term-1-1')!.getAttribute('data-highlight')).toBe('true');
  });

  it('keeps editable draft settings in the header for a Director', async () => {
    sessionStorage.setItem('user', JSON.stringify({ role: 'director', department_id: 1, permissions: ['curriculum.manage'] }));
    renderImport();
    await continueToUpload();
    expect(screen.queryByText('No matching file?')).toBeNull();
    expect(screen.queryByRole('button', { name: /Download CSV template/ })).toBeNull();
    const input = () => document.getElementById('curriculum-import-file') as HTMLInputElement;
    fireEvent.change(input(), { target: { files: [excelFile()] } });
    await screen.findByRole('button', { name: /^Curriculum details/ });
    fireEvent.click(screen.getByRole('button', { name: 'Done editing' }));
    expect(screen.getByRole('heading', { name: 'Configure categories and class time' })).toBeDefined();
    expect(screen.queryByRole('button', { name: /^(Edit|View) settings$/ })).toBeNull();
    expect(screen.queryByText('Classification rules')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /import settings/i }));
    expect(screen.getByRole('dialog', { name: 'Curriculum import settings' })).toBeDefined();
    expect(screen.getByText(/Changes apply to this import only/)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Save settings' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  });

  it('applies saved rules and rates immediately, preserves course overrides, and requires a fresh review', async () => {
    const itRule = { match_kind: 'prefix', match_value: 'IT', category: 'major' } as const;
    const gecRule = { match_kind: 'prefix', match_value: 'GEC', category: 'minor' } as const;
    const original = { ...settings, can_manage: true, rules: [itRule] };
    service.getSettings.mockResolvedValueOnce(original);
    renderImport();
    await continueToUpload();
    fireEvent.change(document.getElementById('curriculum-import-file')!, { target: { files: [excelFile()] } });
    await screen.findByRole('button', { name: /^Curriculum details/ }, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: /^Curriculum details/ }));
    fireEvent.change(screen.getByLabelText(/curriculum name/i), { target: { value: 'BSIT 2026' } });
    fireEvent.change(screen.getByLabelText(/effective school year/i), { target: { value: '2026-2027' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done editing' }));
    fireEvent.click(screen.getByLabelText('Select IT 101'));
    fireEvent.click(screen.getByRole('button', { name: 'Major' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit course GEC 1' }));
    const courseDialog = screen.getByRole('dialog', { name: 'Edit course GEC 1' });
    fireEvent.click(within(courseDialog).getByRole('button', { name: 'Major' }));
    fireEvent.click(within(courseDialog).getByRole('button', { name: 'Done' }));
    fireEvent.click(screen.getByRole('button', { name: /^Edit hours per unit for GEC 1/ }));
    const hoursDialog = screen.getByRole('dialog', { name: 'Edit Hours per Unit' });
    fireEvent.change(within(hoursDialog).getByLabelText('Lecture'), { target: { value: '1.5' } });
    fireEvent.click(within(hoursDialog).getByRole('button', { name: 'Apply hours' }));

    const firstCheck = { ...validation(true), issues: [], counts: { errors: 0, notices: 0, warnings: 0 } };
    const confirmImport = () => screen.getByRole('button', { name: 'Confirm and import' });
    service.validate.mockResolvedValueOnce(firstCheck);
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Import' }));
    await waitFor(() => expect(confirmImport()).toHaveProperty('disabled', false));

    let finishEarlierCheck!: (result: ValidationResult) => void;
    service.validate.mockReturnValueOnce(new Promise<ValidationResult>((resolve) => { finishEarlierCheck = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: 'Validate' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    fireEvent.click(screen.getByRole('button', { name: 'Import settings' }));
    const settingsDialog = screen.getByRole('dialog', { name: 'Curriculum import settings' });
    fireEvent.change(within(settingsDialog).getByLabelText('Classification for rule 1'), { target: { value: 'minor' } });
    fireEvent.click(within(settingsDialog).getByRole('button', { name: 'Add rule' }));
    fireEvent.change(within(settingsDialog).getByLabelText('Prefix for rule 2'), { target: { value: 'GEC' } });
    fireEvent.change(within(settingsDialog).getByLabelText('Classification for rule 2'), { target: { value: 'minor' } });
    fireEvent.change(within(settingsDialog).getByLabelText('Lecture'), { target: { value: '2' } });
    fireEvent.click(within(settingsDialog).getByRole('button', { name: 'Save settings' }));

    await screen.findByRole('button', { name: 'Edit hours per unit for IT 101: 7 h a week' });
    expect(toast.success).toHaveBeenCalledWith('Import settings saved', 'The updated rules and class hours apply to this import.');
    const itCourse = screen.getByRole('button', { name: 'Edit course IT 101' }).closest('tr')!;
    const gecCourse = screen.getByRole('button', { name: 'Edit course GEC 1' }).closest('tr')!;
    expect(within(itCourse).getByText('Minor')).toBeDefined();
    expect(within(gecCourse).getByText('Major')).toBeDefined();
    expect(within(gecCourse).getByText('Overrides Minor rule')).toBeDefined();
    expect(within(gecCourse).getByRole('button', { name: 'Edit hours per unit for GEC 1: 3 h a week, custom' })).toBeDefined();
    expect(service.validate).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Validate' })).toBeNull();

    let finishFreshCheck!: (result: ValidationResult) => void;
    service.validate.mockReturnValueOnce(new Promise<ValidationResult>((resolve) => { finishFreshCheck = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Import' }));
    await act(async () => { finishEarlierCheck(firstCheck); });
    expect(confirmImport()).toHaveProperty('disabled', true);
    await waitFor(() => expect(service.validate).toHaveBeenCalledTimes(3));
    await act(async () => { finishFreshCheck(firstCheck); });
    await waitFor(() => expect(confirmImport()).toHaveProperty('disabled', false));
    const [itRow, gecRow] = service.validate.mock.calls[2][0].rows;
    expect(itRow.category).toBeNull();
    expect(itRow).not.toHaveProperty('lecture_minutes_per_unit');
    expect(gecRow).toMatchObject({ category: 'major', lecture_minutes_per_unit: 90 });
    expect(service.validate.mock.calls[2][0].draft_settings).toEqual({
      basis_revision: original.revision,
      lecture_minutes_per_unit: 120,
      laboratory_minutes_per_unit: 180,
      rules: [{ ...itRule, category: 'minor' }, gecRule],
    });
  }, 20_000);

  it('shows Step 4 errors and notices as separate badges in the heading button', async () => {
    renderImport();
    await continueToUpload();
    const input = document.getElementById('curriculum-import-file') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [excelFile()] } });
    fireEvent.click(await screen.findByRole('button', { name: /^Curriculum details/ }));
    fireEvent.change(screen.getByLabelText(/curriculum name/i), { target: { value: 'BSIT 2026' } });
    fireEvent.change(screen.getByLabelText(/effective school year/i), { target: { value: '2026-2027' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    const error = (row_id: string) => ({ key: `catalog_credit_mismatch:${row_id}`, code: 'catalog_credit_mismatch', severity: 'error' as const, row_id, field: 'code', message: `${row_id} differs from the catalog.` });
    const base = validation(true);
    service.validate.mockResolvedValueOnce({ ...base, valid: false, counts: { errors: 2, notices: 1, warnings: 0 }, issues: [error('r1'), error('r2'), ...base.issues] });
    fireEvent.click(screen.getByRole('button', { name: /Import\s*Review and confirm/ }));
    expect(screen.queryByTestId('issue-counts')).toBeNull();
    const button = await screen.findByRole('button', { name: 'Validation results: 2 errors, 1 notice' });
    expect(button.tagName).toBe('BUTTON');
    expect(screen.getByText('2 errors').className).toContain('text-red-700');
    expect(screen.getByText('1 notice').className).toContain('bg-accent/15');
    expect(screen.getByText('Import is blocked: 2 errors to correct.')).toBeDefined();
    fireEvent.click(button);
    const results = screen.getByRole('dialog', { name: 'Validation results' });
    expect(within(results).getByText('r1 differs from the catalog.')).toBeDefined();
    expect(within(results).getByText('r2 differs from the catalog.')).toBeDefined();
  });

  it('lets users retry if the automatic validation request fails', async () => {
    renderImport();
    await continueToUpload();
    fireEvent.change(document.getElementById('curriculum-import-file')!, { target: { files: [excelFile()] } });
    fireEvent.click(await screen.findByRole('button', { name: /^Curriculum details/ }));
    fireEvent.change(screen.getByLabelText(/curriculum name/i), { target: { value: 'BSIT 2026' } });
    fireEvent.change(screen.getByLabelText(/effective school year/i), { target: { value: '2026-2027' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    service.validate.mockRejectedValueOnce({ config: { method: 'post' } });
    fireEvent.click(screen.getByRole('button', { name: /Import\s*Review and confirm/ }));
    await screen.findByRole('alert');
    expect(service.validate).toHaveBeenCalledTimes(1);
    const confirmImport = screen.getByRole('button', { name: 'Confirm and import' });
    expect(confirmImport).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: /^Validation results/ }));
    const results = screen.getByRole('dialog', { name: 'Validation results' });
    expect(within(results).getByText('Could not reach the server to validate the draft. Try again.')).toBeDefined();
    fireEvent.click(within(results).getByRole('button', { name: 'Done' }));

    service.validate.mockResolvedValueOnce(validation(true));
    fireEvent.click(screen.getByRole('button', { name: 'Validate' }));
    await waitFor(() => expect(confirmImport).toHaveProperty('disabled', false));
    expect(service.validate).toHaveBeenCalledTimes(2);
    expect(service.commit).not.toHaveBeenCalled();
  });

  it('shows the red source note, lets it be placed, and sends it for validation', async () => {
    const extraction = extractCurriculumLayout(fixture.pages as never);
    vi.mocked(extractPdf).mockResolvedValueOnce({ ...extraction, rows: extraction.rows.slice(0, 2), groups: [] });
    renderImport();
    await continueToUpload();
    const input = document.getElementById('curriculum-import-file') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], 'tcc.pdf')] } });
    await screen.findByRole('button', { name: /^Jump to First Year: 2 courses/ });
    const text = 'Note: Math prep(Pre-Calculus for NON-STEM(Algebra & Trigo) for GAS, HUMSS, ABM to be taken only';

    // Until the details are opened after upload, their button carries a "!".
    expect(screen.getByRole('button', { name: 'Curriculum details, not reviewed yet' })).toBeDefined();

    // The note shows with First Year in its printed colour, as document content rather than an error.
    const notes = screen.getByRole('region', { name: 'Notes from the curriculum document' });
    const red = Array.from(notes.querySelectorAll<HTMLElement>('span[style]')).find((span) => span.textContent === text)!;
    expect(red.style.color).toBe('rgb(192, 0, 0)');
    expect(notes.textContent).toContain('First Year:');

    fireEvent.click(screen.getByRole('button', { name: /^Curriculum details/ }));
    const dialog = screen.getByRole('dialog', { name: 'Curriculum details' });
    expect(dialog.textContent).toContain(`As printed: _______${text}`);
    expect(within(dialog).queryByRole('textbox', { name: /note/i })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /add note|add transcription/i })).toBeNull();
    expect((screen.getByLabelText('Placement of note 1') as HTMLSelectElement).value).toBe('year-1');
    fireEvent.change(screen.getByLabelText('Placement of note 1'), { target: { value: 'term-1-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: 'Curriculum details' })).toBeDefined();

    service.validate.mockResolvedValueOnce(validation(true));
    fireEvent.click(screen.getByRole('button', { name: 'Done editing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Import' }));
    await waitFor(() => expect(service.validate).toHaveBeenCalledTimes(1));
    const sent = service.validate.mock.calls[0][0];
    expect(sent.rows).toHaveLength(2);
    expect(sent.notes).toEqual([
      { id: 'n1', source_text: `_______${text}`, text, runs: [{ length: [...text].length, color: '#C00000' }], scope: { level: 'term', year_level: 1, semester: 1 }, provenance: { kind: 'pdf', page: 1, bbox: expect.any(Array) }, flags: [] },
    ]);
    expect(sent.metadata.notes).toEqual([text]);
  }, 20_000);

  it('asks what an unread part of the document holds, as a fact rather than a reason, and sends it', async () => {
    const real = extractCurriculumLayout(fixture.pages as never);
    const unread: UnreadRegion[] = [
      { reason: 'image', page: 1, bbox: [40, 400, 300, 460] },
      { reason: 'unrecognized_text', page: 2, text: 'Scanned annex' },
    ];
    vi.mocked(extractPdf).mockResolvedValueOnce({ ...real, rows: real.rows.slice(0, 2), groups: [], unread });
    renderImport();
    await continueToUpload();
    const input = document.getElementById('curriculum-import-file') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], 'tcc.pdf')] } });
    await screen.findByText(/an image in the course area was not read/);

    fireEvent.click(screen.getByRole('button', { name: /^Curriculum details/ }));
    const choices = screen.getByRole('radiogroup', { name: 'What part 1 of the document holds' });
    expect(choices.querySelectorAll('input[type="radio"]')).toHaveLength(2);
    expect(screen.queryByPlaceholderText(/reason/i)).toBeNull();
    fireEvent.click(within(choices).getByLabelText('It holds no note'));
    const text = 'Bridging courses: see the scanned annex.';
    fireEvent.change(screen.getByRole('textbox', { name: 'Transcribe a note' }), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'Add transcription' }));
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'What part 2 of the document holds' })).getByLabelText('I typed its note in'));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    service.validate.mockResolvedValueOnce(validation(true));
    fireEvent.click(screen.getByRole('button', { name: 'Done editing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Import' }));
    await waitFor(() => expect(service.validate).toHaveBeenCalledTimes(1));
    const sent = service.validate.mock.calls[0][0];
    expect(sent.source.unread).toEqual([{ ...unread[0], resolution: 'no_note' }, { ...unread[1], resolution: 'transcribed' }]);
    expect(sent.notes).toContainEqual({ id: 'm1', source_text: null, text, runs: [{ length: [...text].length, color: null }], scope: { level: 'curriculum' }, provenance: null, flags: ['manual'] });
  });

  it('keeps a replacement upload in progress when a canceled workbook finishes later', async () => {
    let finishCanceled!: () => void;
    let finishReplacement!: () => void;
    onWorkbookRead.mockImplementationOnce(() => new Promise<void>(resolve => { finishCanceled = resolve; }));
    onWorkbookRead.mockImplementationOnce(() => new Promise<void>(resolve => { finishReplacement = resolve; }));
    renderImport();
    await continueToUpload();
    const input = document.getElementById('curriculum-import-file') as HTMLInputElement;

    fireEvent.change(input, { target: { files: [excelFile(workbookRows, 'canceled.xlsx')] } });
    await waitFor(() => expect(onWorkbookRead).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/ }));
    expect(screen.queryByText('canceled.xlsx')).toBeNull();

    const replacement = [['1', 'First Semester', 'IT 202', 'Networking', '2', '0', '2', 'none']];
    fireEvent.change(input, { target: { files: [excelFile(replacement, 'replacement.xlsx')] } });
    await waitFor(() => expect(onWorkbookRead).toHaveBeenCalledTimes(2));
    await act(async () => { finishCanceled(); });
    expect(screen.getByRole('button', { name: /^Cancel$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Edit table/ }).getAttribute('aria-current')).toBeNull();

    await act(async () => { finishReplacement(); });
    expect(await screen.findByDisplayValue('IT 202')).toBeTruthy();
    expect(screen.queryByDisplayValue('IT 101')).toBeNull();
  });

  it.each(['curriculum.csv', 'curriculum.docx'])('rejects %s and lists PDF and Excel as the upload formats', async (filename) => {
    renderImport();
    await continueToUpload();
    const input = document.getElementById('curriculum-import-file') as HTMLInputElement;
    const supported = screen.getByRole('list', { name: 'Supported files' });
    expect(within(supported).getAllByRole('listitem')).toHaveLength(2);
    expect(within(supported).getByText('PDF')).toBeTruthy();
    expect(within(supported).getByText('XLSX')).toBeTruthy();
    expect(input.accept).toBe('.pdf,.xlsx');

    const files = [new File(['x'], filename)];
    if (filename.endsWith('.csv')) fireEvent.change(input, { target: { files } });
    else fireEvent.drop(input.labels![0], { dataTransfer: { files } });
    expect((await screen.findByRole('alert')).textContent).toContain('Choose a PDF or Excel (.xlsx) file.');
    expect(screen.queryByRole('button', { name: /^Curriculum details/ })).toBeNull();
  });
});
