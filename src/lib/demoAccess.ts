export const DEMO_PATH = '/demo';
export const DEMO_WORKSPACES_PATH = '/demo/workspaces';
export const DEMO_SESSION_PATH = '/demo/session';
const standaloneDemo = import.meta.env.MODE === 'demo';
const pathname = typeof window === 'undefined' ? '' : window.location.pathname;
const sameSiteDemo = !standaloneDemo && import.meta.env.VITE_DEMO_URL === DEMO_PATH &&
  (pathname === DEMO_PATH || pathname.startsWith(`${DEMO_PATH}/`));

// A full page load chooses the workspace before the router, storage and API client initialize.
export const DEMO_BASENAME = sameSiteDemo ? DEMO_PATH : undefined;
export const DEMO_PICKER_ROUTE = sameSiteDemo ? '/' : DEMO_PATH;
const apiRoot = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '').replace(/\/api$/, '');
export const DEMO_API_BASE_URL = sameSiteDemo ? `${apiRoot}/demo-api/api` : undefined;
export const IS_DEMO = standaloneDemo || sameSiteDemo;
export const SESSION_ENTRY_URL = IS_DEMO ? DEMO_PATH : '/login';
export const scopeDemoKey = (key: string): string => sameSiteDemo ? `wicars:demo:${key}` : key;

export const DEMO_ACCESS_URL = IS_DEMO
  ? DEMO_PICKER_ROUTE
  : import.meta.env.VITE_DEMO_URL || (import.meta.env.DEV ? `http://127.0.0.1:5175${DEMO_PATH}` : undefined);
export const PRIMARY_LOGIN_URL = standaloneDemo
  ? import.meta.env.VITE_PRIMARY_LOGIN_URL || (import.meta.env.DEV ? 'http://127.0.0.1:5173/login' : undefined)
  : '/login';
export const PRIMARY_LANDING_URL = IS_DEMO && PRIMARY_LOGIN_URL && URL.canParse('/', PRIMARY_LOGIN_URL)
  ? new URL('/', PRIMARY_LOGIN_URL).href
  : '/';
