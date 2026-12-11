export const DEMO_PATH = '/demo';
export const DEMO_WORKSPACES_PATH = '/demo/workspaces';
export const DEMO_SESSION_PATH = '/demo/session';
export const IS_DEMO = import.meta.env.MODE === 'demo';
export const DEMO_ACCESS_URL = IS_DEMO
  ? DEMO_PATH
  : import.meta.env.VITE_DEMO_URL || (import.meta.env.DEV ? `http://127.0.0.1:5175${DEMO_PATH}` : undefined);
export const PRIMARY_LOGIN_URL = IS_DEMO
  ? import.meta.env.VITE_PRIMARY_LOGIN_URL || (import.meta.env.DEV ? 'http://127.0.0.1:5173/login' : undefined)
  : '/login';
export const PRIMARY_LANDING_URL = IS_DEMO && PRIMARY_LOGIN_URL && URL.canParse('/', PRIMARY_LOGIN_URL)
  ? new URL('/', PRIMARY_LOGIN_URL).href
  : '/';
