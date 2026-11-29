import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import InstructorAssignmentRedirect from './InstructorAssignmentRedirect';

function Destination() {
  const { pathname, search, hash } = useLocation();
  return <output>{pathname}{search}{hash}</output>;
}

const openLegacyLink = (base: string, suffix = '') => render(
  <MemoryRouter initialEntries={[`${base}/instructor-assignment${suffix}`]}>
    <Routes>
      <Route path={`${base}/instructor-assignment`} element={<InstructorAssignmentRedirect base={base} />} />
      <Route path={`${base}/schedule-management`} element={<Destination />} />
      <Route path={`${base}/cross-department-assignments`} element={<Destination />} />
    </Routes>
  </MemoryRouter>,
);

afterEach(cleanup);

describe('Instructor Assignment links', () => {
  it.each(['/secretary', '/director', '/program_head'])('opens local staffing for %s', async (base) => {
    openLegacyLink(base);
    expect(await screen.findByText(`${base}/schedule-management?assign=instructors`)).toBeTruthy();
  });

  it('preserves the department and extra location details on an incoming link', async () => {
    openLegacyLink('/program_head', '?department=7&view=grid#timetable');
    expect(await screen.findByText('/program_head/cross-department-assignments?department=7&view=grid#timetable')).toBeTruthy();
  });

  it('opens local staffing when the department query does not identify an offering', async () => {
    openLegacyLink('/secretary', '?department=invalid');
    expect(await screen.findByText('/secretary/schedule-management?assign=instructors')).toBeTruthy();
  });
});
