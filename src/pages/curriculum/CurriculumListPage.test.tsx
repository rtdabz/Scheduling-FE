import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Curriculum } from '../../types/curriculum';

const role = vi.hoisted(() => ({ current: 'secretary' }));
const author = vi.hoisted(() => ({ allowed: false }));

const curriculum = (id: number, name: string, status: Curriculum['status']) => ({
  id, name, code: `C-${id}`, status, effective_school_year: '2025-2026', courses_count: 0,
  department_id: 1, program_id: 1, created_at: `2025-01-0${id}T00:00:00Z`,
}) as unknown as Curriculum;

const list = [
  curriculum(1, 'Active One', 'active'),
  curriculum(2, 'Active Two', 'active'),
  curriculum(3, 'Deactivated One', 'deactivated'),
  curriculum(4, 'Archived One', 'archived'),
];

vi.mock('../../lib/storedUser', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/storedUser')>()),
  getStoredUser: () => ({ role: role.current, department_id: 1, program_id: null }),
  getStoredUserRole: () => role.current,
  getStoredUserDepartmentId: () => 1,
  hasStoredCapability: (capability: string) => capability === 'curriculum.manage' && role.current !== 'vpaa',
}));
vi.mock('../../lib/curriculumAccess', () => ({ canAuthorCurriculum: () => author.allowed }));
vi.mock('../../lib/dataCache', () => ({
  getCachedData: () => undefined,
  hasCachedData: () => false,
  loadCachedData: (_key: string, load: () => Promise<unknown>) => load(),
  setCachedData: vi.fn(),
}));
vi.mock('../../services/curriculum/curriculumService', () => ({
  curriculumService: { getCurriculumList: vi.fn(async () => list) },
}));
vi.mock('../../lib/api', () => ({ default: { get: vi.fn(async () => ({ data: [] })) } }));
vi.mock('../../hooks/useLiveRefresh', () => ({ useLiveRefresh: vi.fn() }));
vi.mock('../../hooks/useWorkflowGuide', () => ({ useWorkflowGuide: vi.fn() }));
vi.mock('../../components/help/WorkflowGuideButton', () => ({ default: () => null }));
// A stable toast, like the real context's, so the data loader is not recreated on every render.
const toastContext = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {}, info: () => {} }, confirm: () => {} }));
vi.mock('../../context/ToastContext', () => ({ useToast: () => toastContext }));

import CurriculumListPage from './CurriculumListPage';
import { useWorkflowGuide } from '../../hooks/useWorkflowGuide';
import { curriculumService } from '../../services/curriculum/curriculumService';

const renderPage = () => render(<MemoryRouter><CurriculumListPage /></MemoryRouter>);
const statusButton = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}\\s*\\d+$`, 'i') });

afterEach(() => {
  cleanup();
  vi.mocked(useWorkflowGuide).mockClear();
  role.current = 'secretary';
  author.allowed = false;
});

describe('curriculum help context', () => {
  const steps = () => {
    const guide = vi.mocked(useWorkflowGuide).mock.calls.at(-1)![0];
    return typeof guide.steps === 'function' ? guide.steps() : guide.steps;
  };

  it.each(['secretary', 'director', 'program_head'])('routes %s to the import with one entry point', async (userRole) => {
    role.current = userRole;
    render(
      <MemoryRouter initialEntries={[`/${userRole}/curriculum`]}>
        <Routes>
          <Route path={`/${userRole}/curriculum`} element={<CurriculumListPage />} />
          <Route path={`/${userRole}/curriculum/import`} element={<h1>Curriculum import page</h1>} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByText('Active One');
    expect(screen.queryByRole('button', { name: 'Classification rules' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Import Curriculum' }));
    expect(await screen.findByRole('heading', { name: 'Curriculum import page' })).toBeTruthy();
  });

  it('explains import without requiring navigation or claiming an import', async () => {
    renderPage();
    await screen.findByText('Active One');
    const importStep = steps().find((step) => step.element === '#curriculum-import-button');
    expect(importStep).toBeTruthy();
    expect(importStep?.action).toBeUndefined();
    expect(importStep?.description).toContain('separate page');
    expect(importStep?.description).toContain('review the classification rules');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('gives Program Heads Import Curriculum only, like the department office', async () => {
    role.current = 'program_head';
    renderPage();
    await screen.findByText('Active One');
    expect(screen.queryByRole('button', { name: 'Create Curriculum' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Classification rules' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Import Curriculum' })).toBeTruthy();
    expect(steps().some((step) => step.element === '#curriculum-import-button')).toBe(true);
    expect(steps().some((step) => step.element === '#curriculum-create-button')).toBe(false);
  });

  it('includes required effective years and a review-only save in an existing form', async () => {
    role.current = 'dean';
    renderPage();
    await screen.findByText('Active One');
    fireEvent.click(screen.getByRole('button', { name: 'Create Curriculum' }));
    const formSteps = steps();
    expect(formSteps.some((step) => step.element === '#curriculum-effective-year')).toBe(true);
    expect(formSteps.every((step) => step.action === undefined || step.action === 'complete')).toBe(true);
    formSteps.forEach((step) => expect(document.querySelector(step.element)).toBeTruthy());
    expect((screen.getByRole('textbox', { name: 'Start year' }) as HTMLInputElement).value).toBe('');
    expect(screen.queryByText('Curriculum name is required')).toBeNull();
  });

  it('keeps read-only help on controls the reviewer can use', async () => {
    role.current = 'vpaa';
    renderPage();
    await screen.findByText('Active One');
    const reviewSteps = steps();
    expect(reviewSteps.some((step) => /create|import/.test(step.element))).toBe(false);
    reviewSteps.forEach((step) => expect(document.querySelector(step.element)).toBeTruthy());
  });
});

describe('Secretary curriculum status buttons', () => {
  it('blocks deactivation for active-semester schedules in both views', async () => {
    author.allowed = true;
    vi.mocked(curriculumService.getCurriculumList).mockResolvedValueOnce([
      { ...list[0], scheduled_sections_count: 1, active_semester_scheduled_sections_count: 0 },
      { ...list[1], scheduled_sections_count: 1, active_semester_scheduled_sections_count: 1 },
    ]);
    renderPage();

    const reason = 'This curriculum has schedules plotted in the active semester.';
    expect((await screen.findByTitle(reason) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTitle('Withdraw this curriculum from service') as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByTitle('List View'));
    const scheduled = screen.getByRole<HTMLButtonElement>('button', { name: 'Deactivate Active Two' });
    expect(scheduled.disabled).toBe(true);
    expect(scheduled.title).toBe(reason);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Deactivate Active One' }).disabled).toBe(false);
  });

  it('blocks archiving only for active-semester schedules in both views', async () => {
    author.allowed = true;
    const earlier = { ...list[2], scheduled_sections_count: 1, active_semester_scheduled_sections_count: 0 };
    const current = {
      ...curriculum(5, 'Deactivated Two', 'deactivated'),
      scheduled_sections_count: 1,
      active_semester_scheduled_sections_count: 1,
    };
    vi.mocked(curriculumService.getCurriculumList).mockResolvedValueOnce([earlier, current]);
    renderPage();
    await waitFor(() => expect(within(statusButton('Deactivated')).getByText('2')).toBeTruthy());
    fireEvent.click(statusButton('Deactivated'));

    const cardArchive = (item: Curriculum) => within(screen.getByRole('button', { name: `Manage courses for ${item.name}` }))
      .getByRole<HTMLButtonElement>('button', { name: 'Archive' });
    const reason = 'This curriculum has schedules plotted in the active semester.';
    expect(cardArchive(earlier).disabled).toBe(false);
    expect(cardArchive(current).disabled).toBe(true);
    expect(cardArchive(current).title).toBe(reason);

    fireEvent.click(screen.getByTitle('List View'));
    const rowArchive = (item: Curriculum) => screen.getByRole<HTMLButtonElement>('button', { name: `Archive ${item.name}` });
    expect(rowArchive(earlier).disabled).toBe(false);
    expect(rowArchive(current).disabled).toBe(true);
    expect(rowArchive(current).title).toBe(reason);
  });

  it('shows only Active and Deactivated with counts, opening on Active', async () => {
    renderPage();

    await waitFor(() => expect(screen.getByText('Active One')).toBeTruthy());
    expect(within(statusButton('Active')).getByText('2')).toBeTruthy();
    expect(within(statusButton('Deactivated')).getByText('1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Archived\s*\d+$/i })).toBeNull();
    expect(screen.queryByRole('option', { name: 'All Status' })).toBeNull();
    expect(screen.getByText('Active Two')).toBeTruthy();
    expect(screen.queryByText('Deactivated One')).toBeNull();
  });

  it('switches the listed curricula when a status is selected', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Active One')).toBeTruthy());

    fireEvent.click(statusButton('Deactivated'));
    expect(screen.getByText('Deactivated One')).toBeTruthy();
    expect(screen.queryByText('Active One')).toBeNull();
    expect(screen.queryByText('Archived One')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Archived Courses' })).toBeNull();

    fireEvent.click(statusButton('Active'));
    expect(screen.getByText('Active One')).toBeTruthy();
    expect(screen.queryByText('Deactivated One')).toBeNull();
  });

  it('keeps the status dropdown for other curriculum managers', async () => {
    role.current = 'program_head';
    renderPage();
    await waitFor(() => expect(screen.getByText('Active One')).toBeTruthy());

    expect(screen.getByRole('option', { name: 'All Status' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Active\s*\d+$/i })).toBeNull();
    expect(screen.getByText('Deactivated One')).toBeTruthy();
  });

  it('gives the VPAA a course archive link alongside the curriculum status buttons', async () => {
    role.current = 'vpaa';
    renderPage();
    await waitFor(() => expect(screen.getByText('Active One')).toBeTruthy());

    expect(statusButton('Active')).toBeTruthy();
    expect(statusButton('Deactivated')).toBeTruthy();
    expect(within(statusButton('Archived')).getByText('1')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Archived Courses' }).getAttribute('href')).toBe('/curriculum/archived-courses');
    fireEvent.click(statusButton('Archived'));
    expect(screen.getByText('Archived One')).toBeTruthy();
  });
});
