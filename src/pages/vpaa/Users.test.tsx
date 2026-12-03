import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { get, post, toastError } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), toastError: vi.fn() }));
vi.mock('../../lib/api', () => ({ default: { get, post, put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('../../context/ToastContext', () => ({
  useToast: () => ({
    toast: { success: vi.fn(), error: toastError, warning: vi.fn(), info: vi.fn() },
    confirm: vi.fn(),
  }),
}));

import VpaaUsers from './Users';
import { clearDataCache } from '../../lib/dataCache';

const department = { id: 1, department_name: 'College of Computer Studies', department_code: 'CCS', logo: null };
const program = { id: 7, department_id: 1, major: null, code: 'BSIT', name: 'BS Information Technology' };
const rosterInstructor = {
  id: 5, first_name: 'Maria', middle_name: null, last_name: 'Santos',
  employment_type: 'full-time', max_units: 24, program_id: null, status: 'active',
};

const createdUser = (payload: Record<string, unknown>) => ({
  id: 99, name: 'Created', username: 'ccsdean', email: payload.email, role: payload.role,
  department_id: 1, department, is_active: true, created_at: '2026-11-07T00:00:00Z',
});

beforeEach(() => {
  clearDataCache();
  sessionStorage.clear();
  toastError.mockReset();
  get.mockImplementation((url: string) => {
    const data: Record<string, unknown> = {
      '/user': [],
      '/departments': [department],
      '/programs': [program],
      '/user/linkable-faculty': [rosterInstructor],
      '/user/instructor-defaults': { default_max_units: 18 },
    };
    return Promise.resolve({ data: data[url] ?? [] });
  });
  post.mockImplementation((_url: string, payload: Record<string, unknown>) =>
    Promise.resolve({ data: { data: createdUser(payload) } }));
});

afterEach(cleanup);

const openCreateModal = async () => {
  render(<VpaaUsers />);
  fireEvent.click(await screen.findByText('Add User'));
  await screen.findByText('Create New Account');
};

const fillAccount = ({ first = 'Ana', last = 'Reyes', role = 'Secretary' } = {}) => {
  fireEvent.change(screen.getByLabelText(/Last Name/), { target: { value: last } });
  fireEvent.change(screen.getByLabelText(/First Name/), { target: { value: first } });
  fireEvent.change(screen.getByLabelText(/Institutional Email/), { target: { value: 'person@school.edu.ph' } });
  fireEvent.change(screen.getByLabelText('Role'), { target: { value: role } });
  fireEvent.change(screen.getByLabelText(/Assigned Department/), { target: { value: '1' } });
};

const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));

describe('Director accounts', () => {
  it('creates a Director with department scope and no program', async () => {
    await openCreateModal();
    fillAccount({ role: 'Director' });
    submit();

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0][1]).toMatchObject({ role: 'director', department_id: 1, program_id: null });
  });

  it('notes the shared Secretary/Director slot but leaves the decision to the API', async () => {
    get.mockImplementation((url: string) => {
      const data: Record<string, unknown> = {
        '/user': [{ id: 3, name: 'Sam Sec', username: 'sam', email: 'sam@school.edu.ph', role: 'secretary', department_id: 1, department, is_active: true, created_at: '2026-11-01T00:00:00Z' }],
        '/departments': [department],
        '/programs': [program],
      };
      return Promise.resolve({ data: data[url] ?? [] });
    });
    await openCreateModal();
    fillAccount({ role: 'Director' });

    expect(await screen.findByText(/already has an active Secretary \(Sam Sec\)\. A department has one Secretary or one Director/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'Dean' } });
    expect(screen.queryByText(/one Secretary or one Director/)).toBeNull();
  });
});

describe('Create New Account teaching profile', () => {
  it('has no non-teaching option and lets a Secretary skip the instructor record', async () => {
    await openCreateModal();
    fillAccount();

    expect(screen.queryByText(/Non-teaching/i)).toBeNull();
    expect(screen.getByText('Optional')).toBeTruthy();
    expect(screen.queryByRole('radiogroup', { name: 'Instructor record' })).toBeNull();

    submit();

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0][1]).toMatchObject({ role: 'secretary', faculty_mode: 'none', faculty_id: null, designation_ids: [] });
  });

  it('offers both instructor options to a teaching Secretary with the configured load', async () => {
    await openCreateModal();
    fillAccount();

    fireEvent.click(screen.getByLabelText(/also teaches classes/));

    expect(screen.getByLabelText(/Link existing instructor/)).toBeTruthy();
    expect(screen.getByText('Adds a full-time instructor with a 18-unit load.')).toBeTruthy();

    fireEvent.click(screen.getByLabelText(/Create new instructor profile/));
    submit();

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0][1]).toMatchObject({ faculty_mode: 'create', faculty_id: null });
  });

  it('requires a Dean to link or create, and links through the searchable selector', async () => {
    await openCreateModal();
    fillAccount({ role: 'Dean' });

    expect(screen.getByText('Required')).toBeTruthy();
    expect(screen.queryByLabelText(/also teaches classes/)).toBeNull();

    fireEvent.click(screen.getByLabelText(/Link existing instructor/));
    submit();
    expect(await screen.findByText('Select the instructor this account belongs to')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();

    await waitFor(() => expect((screen.getByRole('button', { name: 'Instructor' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Instructor' }));
    fireEvent.change(screen.getByPlaceholderText('Search by name'), { target: { value: 'sant' } });
    fireEvent.click(screen.getByRole('option', { name: /Santos, Maria/ }));

    submit();

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0][1]).toMatchObject({ role: 'dean', faculty_mode: 'link', faculty_id: 5 });
  });

  it('blocks creating a second profile for someone already on the roster', async () => {
    await openCreateModal();
    fillAccount({ first: 'Maria', last: 'Santos', role: 'Program Head' });
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText(/Program \/ Major/),{ target: { value: '7' } });

    // The name match preselects the existing record.
    await waitFor(() => expect((screen.getByLabelText(/Link existing instructor/) as HTMLInputElement).checked).toBe(true));

    fireEvent.click(screen.getByLabelText(/Create new instructor profile/));
    expect(screen.getByText(/is already on this department's roster/)).toBeTruthy();

    submit();
    expect((await screen.findByRole('alert')).textContent).toMatch(/already on this department's roster/);
    expect(post).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Link instead' }));
    submit();

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0][1]).toMatchObject({ faculty_mode: 'link', faculty_id: 5 });
  });

  it('shows validation errors beside their fields', async () => {
    await openCreateModal();
    submit();

    expect(await screen.findByText('Institutional email is required')).toBeTruthy();
    expect(screen.getByText('Last name is required')).toBeTruthy();
    expect(screen.getByText('Department assignment is required')).toBeTruthy();

    post.mockRejectedValueOnce({
      response: { data: { message: 'The email has already been taken.', errors: { email: ['The email has already been taken.'] } } },
    });
    fillAccount();
    submit();

    expect(await screen.findByText('The email has already been taken.')).toBeTruthy();
    expect(toastError).not.toHaveBeenCalled();
    expect(screen.getByText('Create New Account')).toBeTruthy();
  });
});

describe('Create New Account layout', () => {
  it('keeps instructor fields hidden until teaching is turned on, then hides them again', async () => {
    await openCreateModal();
    fillAccount();

    const toggle = screen.getByRole('switch', { name: /also teaches classes/ });
    expect(screen.queryByRole('radiogroup', { name: 'Instructor record' })).toBeNull();

    fireEvent.click(toggle);
    expect(screen.getByRole('radiogroup', { name: 'Instructor record' })).toBeTruthy();

    fireEvent.click(toggle);
    expect(screen.queryByRole('radiogroup', { name: 'Instructor record' })).toBeNull();
  });

  it('shows the program field only for Program Heads', async () => {
    await openCreateModal();
    fillAccount();
    const dialog = within(screen.getByRole('dialog'));

    expect(dialog.queryByLabelText(/Program \/ Major/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'Program Head' } });
    expect(dialog.getByLabelText(/Program \/ Major/)).toBeTruthy();
  });

  it('marks invalid fields and focuses the first one', async () => {
    await openCreateModal();
    submit();

    const lastName = await screen.findByLabelText(/Last Name/);
    await waitFor(() => expect(document.activeElement).toBe(lastName));
    expect(lastName.getAttribute('aria-invalid')).toBe('true');
    expect(lastName.getAttribute('aria-describedby')).toBe('user-last-name-error');
  });

  it('previews the formatted name and generated username, and sends the chosen status', async () => {
    await openCreateModal();
    fillAccount();
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'Dean' } });

    expect(screen.getByText('Ana Reyes')).toBeTruthy();
    expect(screen.getByText('@ccsdean')).toBeTruthy();
    const uploadPhoto = screen.getByRole('button', { name: 'Upload profile photo' });
    expect(uploadPhoto.querySelector('svg.lucide-camera')).toBeTruthy();
    expect(within(uploadPhoto).queryByText('AR')).toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: 'Inactive' }));
    fireEvent.click(screen.getByLabelText(/Create new instructor profile/));
    submit();

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0][1]).toMatchObject({ is_active: false, username: 'ccsdean', profile_picture: null });
  });
});

it('uses the instructor-style profile icon for users without a photo', async () => {
  const account = createdUser({ email: 'account@school.edu.ph', role: 'secretary' });
  const photo = '/profile-photo.png';
  const users = [
    { ...account, id: 1, name: 'Ana Reyes', username: 'ana' },
    { ...account, id: 2, name: 'Maria Santos', username: 'maria', profile_picture: photo },
  ];
  get.mockImplementation((url: string) => Promise.resolve({ data: url === '/user' ? users : [] }));

  const { container } = render(<VpaaUsers />);
  const name = await screen.findByRole('heading', { name: 'Ana Reyes' });
  expect(container.querySelectorAll('svg.lucide-user-round')).toHaveLength(1);
  expect(screen.getByRole('img', { name: 'Maria Santos' }).getAttribute('src')).toBe(photo);
  expect(screen.queryByText('AR')).toBeNull();

  fireEvent.click(name);
  const details = screen.getByRole('dialog', { name: 'Ana Reyes' });
  expect(details.querySelector('svg.lucide-user-round')).toBeTruthy();
  expect(within(details).queryByText('AR')).toBeNull();
  fireEvent.click(within(details).getByRole('button', { name: 'Close modal' }));

  fireEvent.click(screen.getByRole('button', { name: 'List View' }));
  const row = screen.getByRole('row', { name: /Ana Reyes/ });
  expect(row.querySelector('svg.lucide-user-round')).toBeTruthy();
  expect(within(row).queryByText('AR')).toBeNull();
  expect(screen.getByRole('img', { name: 'Maria Santos' }).getAttribute('src')).toBe(photo);
});

describe('Users grid paging', () => {
  it('shows six cards per page independently of the list page size', async () => {
    const roster = Array.from({ length: 12 }, (_, index) => ({
      ...createdUser({ email: `user${index + 1}@school.edu.ph`, role: 'secretary' }),
      id: index + 1, name: `Grid Person ${String(index + 1).padStart(2, '0')}`, username: `grid${index + 1}`,
    }));
    get.mockImplementation((url: string) => Promise.resolve({ data: url === '/user' ? roster : url === '/departments' ? [department] : [] }));

    render(<VpaaUsers />);
    expect(await screen.findByText('Page 1 of 2')).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 3, name: /^Grid Person \d+$/ })).toHaveLength(6);
    expect(screen.queryByText('Grid Person 07')).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Rows per page' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Grid Person 07')).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 3, name: /^Grid Person \d+$/ })).toHaveLength(6);

    const search = screen.getByPlaceholderText('Search name, username, or role...');
    fireEvent.change(search, { target: { value: 'Grid Person 01' } });
    expect(screen.getByText('Grid Person 01')).toBeTruthy();
    expect(screen.getByText('Page 1 of 1')).toBeTruthy();
    fireEvent.change(search, { target: { value: '' } });

    fireEvent.click(screen.getByRole('button', { name: 'List View' }));
    const listPageSize = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Rows per page' });
    expect(listPageSize.value).toBe('10');
    fireEvent.change(listPageSize, { target: { value: '25' } });
    expect(screen.getByText('Grid Person 12')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Grid View' }));
    expect(screen.getAllByRole('heading', { level: 3, name: /^Grid Person \d+$/ })).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: 'List View' }));
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Rows per page' }).value).toBe('25');
    expect(post).not.toHaveBeenCalled();
  });
});
