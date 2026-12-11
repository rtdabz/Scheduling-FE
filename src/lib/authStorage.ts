import { scopeDemoKey } from './demoAccess';

export const AUTH_TOKEN_KEY = scopeDemoKey('token');
export const AUTH_USER_KEY = scopeDemoKey('user');

export const readAuthToken = (): string | null =>
  localStorage.getItem(AUTH_TOKEN_KEY) || sessionStorage.getItem(AUTH_TOKEN_KEY);

export const clearStoredAuth = (): void => {
  localStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(AUTH_USER_KEY);
  sessionStorage.removeItem(AUTH_TOKEN_KEY);
  sessionStorage.removeItem(AUTH_USER_KEY);
};
