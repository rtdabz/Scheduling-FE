import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import AddCourseModal from './AddCourseModal';

afterEach(cleanup);

it('previews exact exceptions and the longest matching prefix and lets the server resolve the category', () => {
  const save = vi.fn(async () => {});
  render(<AddCourseModal
    isOpen
    yearLevel={1}
    semester={1}
    classificationRules={[
      { match_kind: 'prefix', match_value: 'IT', category: 'major' },
      { match_kind: 'prefix', match_value: 'ITE', category: 'minor' },
      { match_kind: 'exact', match_value: 'ITE 101', category: 'major' },
    ]}
    onClose={vi.fn()}
    onSaveCourses={save}
  />);

  fireEvent.change(screen.getByLabelText(/^Code/), { target: { value: 'it101' } });
  expect(screen.getByRole('option', { name: 'Major (auto)' })).toHaveProperty('selected', true);
  fireEvent.change(screen.getByLabelText(/^Code/), { target: { value: 'ite 1010' } });
  expect(screen.getByRole('option', { name: 'Minor (auto)' })).toHaveProperty('selected', true);
  expect(screen.getByText('Prefix ITE')).toBeDefined();
  fireEvent.change(screen.getByLabelText(/^Code/), { target: { value: '  ite  101' } });
  expect(screen.getByRole('option', { name: 'Major (auto)' })).toHaveProperty('selected', true);
  expect(screen.getByText('Exact code ITE 101')).toBeDefined();

  fireEvent.change(screen.getByLabelText(/^Course name/), { target: { value: 'Programming' } });
  fireEvent.change(screen.getByLabelText(/^Lec/), { target: { value: '3' } });
  fireEvent.change(screen.getByLabelText(/^Lab/), { target: { value: '0' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save course' }));
  expect(save).toHaveBeenCalledWith(
    [expect.objectContaining({ courseCode: 'ITE 101', courseCategory: undefined })], 1, 1, expect.any(Function),
  );
});
