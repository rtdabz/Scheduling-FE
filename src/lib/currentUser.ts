import { AUTH_TOKEN_KEY, AUTH_USER_KEY, readAuthToken } from './authStorage';
import api from './api';
import type { StoredUser } from './storedUser';

const FRESH_FOR_MS = 30_000;

let inFlight: Promise<StoredUser> | null = null;
let last: { token: string; user: StoredUser; at: number } | null = null;

const currentToken = (): string => {
  try {
    return readAuthToken() || '';
  } catch {
    return '';
  }
};

export const fetchCurrentUser = <T = StoredUser>(options: { force?: boolean; afterPending?: boolean } = {}): Promise<T> => {
  // A permission-change event needs facts fetched after that event, even when an older read is pending.
  if (options.afterPending && inFlight) {
    return inFlight.catch(() => undefined).then(() => fetchCurrentUser<T>({ force: true }));
  }
  const token = currentToken();
  if (!options.force && last && last.token === token && Date.now() - last.at < FRESH_FOR_MS) {
    return Promise.resolve(last.user as T);
  }

  if (!inFlight) {
    inFlight = api.get<StoredUser>('/me')
      .then(({ data }) => {
        try {
          const storage = localStorage.getItem(AUTH_TOKEN_KEY) ? localStorage : sessionStorage;
          storage.setItem(AUTH_USER_KEY, JSON.stringify(data));
        } catch {
        }
        last = { token, user: data, at: Date.now() };
        return data;
      })
      .finally(() => { inFlight = null; });
  }

  return inFlight as Promise<T>;
};

export const forgetCurrentUser = (): void => {
  last = null;
};
