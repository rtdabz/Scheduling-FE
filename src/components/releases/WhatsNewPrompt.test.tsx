import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RELEASE_CHECK_KEY, RELEASES_API, type ReleaseDetails } from '../../lib/systemReleases';
import WhatsNewPrompt from './WhatsNewPrompt';

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
const dismissToast = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api', () => ({ default: api }));
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ dismiss: dismissToast }) }));

const release = (id: number, title: string, summary: string | null = null): ReleaseDetails => ({
  id, version: `v1.0.${id}`, title, release_date: '2026-12-09', summary, published_at: null,
  modules: [{ name: 'Schedule Management', changes: [
    { category: 'new', description: 'Added a generation option.' },
    { category: 'improved', description: 'Improved conflict detection.' },
  ] }],
});

const pending = (data: ReleaseDetails | null) => ({ data: { data } });

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.setItem(RELEASE_CHECK_KEY, 'login-toast');
});

afterEach(() => {
  cleanup();
  sessionStorage.removeItem(RELEASE_CHECK_KEY);
});

describe('What’s New at sign-in', () => {
  it('renders modules once and acknowledges releases individually before showing the next one', async () => {
    api.get.mockResolvedValueOnce(pending(release(2, 'Latest release', 'Improved schedule generation.')))
      .mockResolvedValueOnce(pending(release(1, 'Earlier release')))
      .mockResolvedValueOnce(pending(null));
    api.put.mockResolvedValue({});

    render(<WhatsNewPrompt />);
    const dialog = await screen.findByRole('dialog', { name: 'TCCSched system update' });
    expect(dialog.querySelector('svg')).toBeNull();
    expect(within(dialog).getByRole('heading', { level: 2, name: 'TCCSched system update' })).toBeTruthy();
    expect(within(dialog).getByRole('heading', { level: 3, name: "Here's What's New!" })).toBeTruthy();
    expect(within(dialog).getByRole('heading', { name: 'Highlights' })).toBeTruthy();
    expect(within(dialog).getAllByText('Improved schedule generation.')).toHaveLength(1);
    expect(within(dialog).getAllByRole('heading', { name: 'Schedule Management' })).toHaveLength(1);
    expect(within(dialog).getByText('New').closest('mark')).not.toBeNull();
    expect(within(dialog).getByText('Improved')).toBeTruthy();
    expect(within(dialog).getByText('v1.0.2')).toBeTruthy();
    expect(sessionStorage.getItem(RELEASE_CHECK_KEY)).toBeNull();
    expect(dismissToast).toHaveBeenCalledWith('login-toast');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Got it' }));
    await screen.findByText('v1.0.1');
    expect(screen.queryByRole('heading', { name: 'Highlights' })).toBeNull();
    expect(api.put.mock.calls).toEqual([[`${RELEASES_API}/2/acknowledgment`]]);

    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.put.mock.calls).toEqual([[`${RELEASES_API}/2/acknowledgment`], [`${RELEASES_API}/1/acknowledgment`]]);
  });

  it('lets the user dismiss a release without acknowledging it, even after a save fails', async () => {
    api.get.mockResolvedValue(pending(release(2, 'Latest release')));
    api.put.mockRejectedValue(new Error('Connection dropped'));

    render(<WhatsNewPrompt />);
    fireEvent.click(await screen.findByRole('button', { name: 'Got it' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Try again');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.put).toHaveBeenCalledTimes(1);
  });

  it('retries a failed next-release check without acknowledging the release again', async () => {
    api.get.mockResolvedValueOnce(pending(release(2, 'Latest release')))
      .mockRejectedValueOnce(new Error('Connection dropped'))
      .mockResolvedValueOnce(pending(release(1, 'Earlier release')));
    api.put.mockResolvedValue({});

    render(<WhatsNewPrompt />);
    fireEvent.click(await screen.findByRole('button', { name: 'Got it' }));
    expect((await screen.findByRole('alert')).textContent).toContain('check for more updates');
    expect(screen.getByText('v1.0.2')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('v1.0.1');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.put.mock.calls).toEqual([[`${RELEASES_API}/2/acknowledgment`]]);
  });

  it('skips the modal when there are no pending releases', async () => {
    api.get.mockResolvedValue(pending(null));
    render(<WhatsNewPrompt />);
    await waitFor(() => expect(sessionStorage.getItem(RELEASE_CHECK_KEY)).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(dismissToast).not.toHaveBeenCalled();
  });

  it('does not reopen the modal after dismissal while an acknowledgment is still saving', async () => {
    api.get.mockResolvedValue(pending(release(2, 'Latest release')));
    let finish = () => {};
    api.put.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));

    render(<WhatsNewPrompt />);
    fireEvent.click(await screen.findByRole('button', { name: 'Got it' }));
    expect(screen.getByRole('button', { name: 'Saving…' }).querySelector('svg')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => finish());
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it('does not fetch pending releases again during ordinary authenticated navigation', () => {
    sessionStorage.removeItem(RELEASE_CHECK_KEY);
    render(<WhatsNewPrompt />);
    expect(api.get).not.toHaveBeenCalled();
  });
});
