import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ActiveSemesterContext } from '../../hooks/useActiveSemester';
import api from '../../lib/api';
import TeachingHistoryModal from './TeachingHistoryModal';

vi.mock('../../lib/api', () => ({ default: { get: vi.fn() } }));

afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('keeps the selected history page and relabels the current semester during a switch', async () => {
  const term = (id: number, year: string, course: string, is_active = false) => ({
    semester_id: id, academic_year: year, semester: '1st', is_active, total_units: 3, section_count: 1,
    courses: [{ course_id: id, course_code: course, course_name: course, units: 3, sections: ['1A'] }],
  });
  const terms = [term(9, '2026-2027', 'NEW101', true), term(8, '2025-2026', 'HIS101'),
    term(7, '2024-2025', 'HIS102'), term(9, '2023-2024', 'LEGACY101')];
  vi.mocked(api.get).mockResolvedValueOnce({ data: { faculty_id: 2, semesters: terms } });
  let finishRefresh!: (response: unknown) => void;
  vi.mocked(api.get).mockReturnValueOnce(new Promise(resolve => { finishRefresh = resolve; }));
  const view = (revision: number, id: number, academic_year: string) => (
    <ActiveSemesterContext.Provider value={{ semester: { id, academic_year, semester: '1st' }, isLoading: false, revision }}>
      <TeachingHistoryModal facultyId={2} facultyName="Example Instructor" onClose={vi.fn()} />
    </ActiveSemesterContext.Provider>
  );

  const { rerender } = render(view(1, 9, '2026-2027'));
  expect(within(await screen.findByRole('heading', { name: /2026-2027/ })).getByText('Current')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Last page' }));
  expect(screen.getByRole('heading', { name: /2023-2024/ })).toBeTruthy();
  expect(screen.queryByText('Current')).toBeNull();

  rerender(view(2, 10, '2027-2028'));
  expect(screen.getByRole('heading', { name: /2023-2024/ })).toBeTruthy();
  expect(screen.queryByText('Current')).toBeNull();

  await act(async () => { finishRefresh({ data: { faculty_id: 2, semesters: [term(10, '2027-2028', 'NEW102', true), ...terms] } }); });
  expect(screen.getByRole('heading', { name: /2023-2024/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'First page' }));
  expect(within(screen.getByRole('heading', { name: /2027-2028/ })).getByText('Current')).toBeTruthy();
  expect(within(screen.getByRole('heading', { name: /2026-2027/ })).queryByText('Current')).toBeNull();
});
