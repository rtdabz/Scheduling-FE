import api, { beginLogout, cancelPendingRequests } from './api';
import { clearDataCache } from './dataCache';
import { disconnectLiveUpdates } from './liveSocket';
import { clearLastActivity, writeLastActivity } from './sessionTimeout';

export interface SignInResponse {
  token: string;
  user: { role: string };
}

const clearStoredSession = (): void => {
  disconnectLiveUpdates();
  clearDataCache();
  clearLastActivity();
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  sessionStorage.removeItem('token');
  sessionStorage.removeItem('user');
};

export const storeSignInSession = (response: SignInResponse, rememberMe = false): void => {
  clearStoredSession();
  const storage = rememberMe ? localStorage : sessionStorage;
  storage.setItem('token', response.token);
  storage.setItem('user', JSON.stringify(response.user));
  writeLastActivity(Date.now());
};

export const logoutCurrentSession = (): void => {
    const token = localStorage.getItem('token') || sessionStorage.getItem('token');
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;

    beginLogout();
    cancelPendingRequests();

    void api.post('/logout', undefined, { headers }).catch(() => undefined);
    clearStoredSession();
};
