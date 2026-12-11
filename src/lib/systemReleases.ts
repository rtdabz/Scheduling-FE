import api from './api';
import { scopeDemoKey } from './demoAccess';
import { formatPhilippineDate } from './philippineTime';

export const RELEASES_API = '/system-releases';
export const RELEASE_CHECK_KEY = scopeDemoKey('wicars:check-release-notes');
export const SYSTEM_UPDATE_TITLE = 'TCCSched system update';

export const releaseCategoryLabels = {
  new: 'New',
  improved: 'Improved',
  fixed: 'Fixed',
  changed: 'Changed',
} as const;

export type ReleaseCategory = keyof typeof releaseCategoryLabels;

export interface ReleaseChange {
  category: ReleaseCategory;
  description: string;
}

export interface ReleaseModule {
  name: string;
  changes: ReleaseChange[];
}

export interface ReleaseDetails {
  id: number;
  version: string;
  title: string;
  release_date: string;
  summary: string | null;
  published_at: string | null;
  modules: ReleaseModule[];
}

export const releaseDate = (value: string) => formatPhilippineDate(value, { month: 'short', day: 'numeric', year: 'numeric' });

export async function fetchPendingRelease(signal?: AbortSignal) {
  const { data } = await api.get<{ data: ReleaseDetails | null }>(`${RELEASES_API}/pending`, { signal });
  return data.data;
}
