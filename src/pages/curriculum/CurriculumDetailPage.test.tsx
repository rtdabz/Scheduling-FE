import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
const { state } = vi.hoisted(() => ({ state: { programId: null as number | null } }));
vi.mock('../../hooks/curriculum/useCurriculumDetail', () => ({ useCurriculumDetail: () => ({
  curriculum: {
    id: 1, department_id: 1, program_id: state.programId,
    hours_defaults: { lecture_minutes_per_unit: 60, laboratory_minutes_per_unit: 180, slot_minutes: 30, max_minutes_per_unit: 600 },
  },
  isLoading: false,
  selectedYear: 1,
  currentYearSemesters: [{
    year_level: 1, semester: 1, totals: { lec: 3, lab: 0, tu: 3 },
    courses: [{ id: 7, code: 'IT 101', title: 'Introduction to Computing', lec_units: 3, lab_units: 0, total_units: 3 }],
  }],
  programs: [],
  yearLevelStats: {},
  handleCourseHoursSaved: vi.fn(),
}) }));
vi.mock('../../components/curriculum/CurriculumHeader', () => ({ default: ({ canActivate }: { canActivate: boolean }) =>
  <div>{canActivate ? 'Activation available' : 'Review only'}</div> }));
import CurriculumDetailPage from './CurriculumDetailPage';
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  sessionStorage.setItem('user', JSON.stringify({ role: 'program_head', department_id: 1, program_id: 2, permissions: ['curriculum.manage'] }));
});
afterEach(cleanup);
describe('curriculum detail ownership controls', () => {
  it.each([null, 3])('keeps program %s read only even with mode=edit', program => {
    state.programId = program;
    render(<MemoryRouter initialEntries={['/?mode=edit']}><CurriculumDetailPage /></MemoryRouter>);
    expect(screen.getByText('Review only')).toBeDefined();
    expect(screen.getByRole('row', { name: /IT 101/ })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Add Course' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Actions' })).toBeNull();
  });
  it('offers course editing and hours without a removal action for the assigned program', () => {
    state.programId = 2;
    render(<MemoryRouter initialEntries={['/?mode=edit']}><CurriculumDetailPage /></MemoryRouter>);
    expect(screen.getByText('Activation available')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Add Course' })).toBeDefined();
    const course = within(screen.getByRole('row', { name: /IT 101/ }));
    expect(course.getByRole('button', { name: 'Edit course details' })).toBeDefined();
    expect(course.getByRole('button', { name: 'Edit hours per unit' })).toBeDefined();
    expect(course.queryByRole('button', { name: 'Remove course' })).toBeNull();
  });
});
