import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  window.history.replaceState(null, '', '/');
  localStorage.clear();
  sessionStorage.clear();
});

it('keeps demo requests and logout separate from the production sign-in on the same origin', async () => {
  vi.stubEnv('VITE_DEMO_URL', '/demo');
  vi.stubEnv('VITE_API_BASE_URL', 'https://api.tccsched.site/api');
  window.history.replaceState(null, '', '/demo/dashboard');

  const { default: api } = await import('./api');
  const { logoutCurrentSession, storeSignInSession } = await import('./authSession');
  const { DEMO_BASENAME, DEMO_PICKER_ROUTE, DEMO_WORKSPACES_PATH } = await import('./demoAccess');
  const requests: Array<{ url?: string; token: unknown }> = [];
  api.defaults.adapter = async (config) => {
    requests.push({ url: api.getUri(config), token: config.headers.get('Authorization') });
    return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
  };

  expect(DEMO_BASENAME).toBe('/demo');
  expect(DEMO_PICKER_ROUTE).toBe('/');

  localStorage.setItem('token', 'production-token');
  localStorage.setItem('user', '{"role":"vpaa"}');
  sessionStorage.setItem('wicars:data-cache:v6:schedules', '{}');
  storeSignInSession({ token: 'demo-token', user: { role: 'secretary' } });
  await api.get(DEMO_WORKSPACES_PATH);
  await api.get('/me');
  logoutCurrentSession();

  await vi.waitFor(() => expect(requests).toEqual([
    { url: 'https://api.tccsched.site/demo-api/api/demo/workspaces', token: undefined },
    { url: 'https://api.tccsched.site/demo-api/api/me', token: 'Bearer demo-token' },
    { url: 'https://api.tccsched.site/demo-api/api/logout', token: 'Bearer demo-token' },
  ]));
  expect(localStorage.getItem('token')).toBe('production-token');
  expect(localStorage.getItem('user')).toBe('{"role":"vpaa"}');
  expect(sessionStorage.getItem('wicars:data-cache:v6:schedules')).toBe('{}');
  expect(sessionStorage.getItem('wicars:demo:token')).toBeNull();
});
