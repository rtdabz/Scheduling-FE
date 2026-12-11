import api, { beginLogout, cancelPendingRequests } from './api';
import { AUTH_TOKEN_KEY, AUTH_USER_KEY, clearStoredAuth, readAuthToken } from './authStorage';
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
  clearStoredAuth();
};

export const storeSignInSession = (response: SignInResponse, rememberMe = false): void => {
  clearStoredSession();
  const storage = rememberMe ? localStorage : sessionStorage;
  storage.setItem(AUTH_TOKEN_KEY, response.token);
  storage.setItem(AUTH_USER_KEY, JSON.stringify(response.user));
  writeLastActivity(Date.now());
};

export const logoutCurrentSession = (): void => {
    const token = readAuthToken();
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;

    beginLogout();
    cancelPendingRequests();

    void api.post('/logout', undefined, { headers }).catch(() => undefined);
    clearStoredSession();
};
