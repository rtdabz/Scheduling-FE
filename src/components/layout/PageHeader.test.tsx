import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import PageHeader from './PageHeader';
import { deanNav } from '../../navigation/deanNav';
import { directorNav } from '../../navigation/directorNav';
import { vpaaNav } from '../../navigation/vpaaNav';

const renderAt = (path: string, nav = deanNav) => render(
  <MemoryRouter initialEntries={[path]}>
    <PageHeader navItems={nav} homePath="/dean/dashboard" />
  </MemoryRouter>,
);

describe('PageHeader', () => {
  afterEach(() => cleanup());

  it('titles a page by its own menu item, not by a sibling whose path prefixes it', () => {
    renderAt('/dean/schedules/approval');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Schedule Approval');
    expect(screen.queryByText('Details')).toBeNull();
  });

  it('titles the Director dashboard with the Director role', () => {
    renderAt('/director/dashboard', directorNav);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Director Dashboard');
  });

  it('still titles the sibling page itself', () => {
    renderAt('/dean/schedules');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Schedules');
  });

  it('names the VPAA course archive in the heading and breadcrumb', () => {
    renderAt('/curriculum/archived-courses', vpaaNav);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Archived Courses');
    const breadcrumb = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
    expect(breadcrumb.queryByText('Archived Courses')).not.toBeNull();
  });
});
