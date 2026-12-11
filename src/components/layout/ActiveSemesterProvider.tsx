import { useEffect, useState, type ReactNode } from 'react';
import { ActiveSemesterContext, type ActiveSemester, type ActiveSemesterState } from '../../hooks/useActiveSemester';
import api from '../../lib/api';
import { clearDataCache } from '../../lib/dataCache';
import { scopeDemoKey } from '../../lib/demoAccess';
import { LIVE_UPDATE_EVENT, type LiveUpdateDetail } from '../../lib/liveUpdates';

const PERIOD_CHECK_INTERVAL_MS = 60_000;

const periodKey = (semester: ActiveSemesterState['semester']): string | undefined =>
  semester === undefined ? undefined : JSON.stringify(semester && [semester.id, semester.academic_year, semester.semester]);

const readSavedPeriod = (key: string): ActiveSemesterState['semester'] => {
  try {
    const saved = sessionStorage.getItem(key);
    return saved === null ? undefined : JSON.parse(saved) as ActiveSemester | null;
  } catch {
    return undefined;
  }
};

export default function ActiveSemesterProvider({ userId, children }: { userId?: number; children: ReactNode }) {
  const [period, setPeriod] = useState<ActiveSemesterState>({ semester: undefined, isLoading: Boolean(userId), revision: 0 });

  useEffect(() => {
    if (!userId) return;

    const storageKey = scopeDemoKey(`wicars:last-active-semester:${userId}`);
    let semester = readSavedPeriod(storageKey);
    let scope = new AbortController();
    let request: AbortController | undefined;
    let revision = 0;
    let initialCheck = true;

    const accept = (next: ActiveSemester | null) => {
      const changed = periodKey(semester) !== periodKey(next);
      if (changed) {
        scope.abort();
        scope = new AbortController();
        clearDataCache();
        revision++;
      }
      semester = next;
      try { sessionStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Storage is optional. */ }
      if (changed || initialCheck) setPeriod({ semester, isLoading: false, revision, signal: scope.signal });
      initialCheck = false;
      if (changed) {
        window.dispatchEvent(new CustomEvent<LiveUpdateDetail>(LIVE_UPDATE_EVENT, { detail: { topics: ['academic-period'] } }));
      }
    };

    const check = (replace = false) => {
      if (document.visibilityState === 'hidden' || (request && !replace)) return;
      request?.abort();
      const controller = new AbortController();
      request = controller;
      void (async () => {
        try {
          const { data } = await api.get<ActiveSemester>('/semesters/active', { signal: controller.signal, timeout: 5000 });
          if (controller.signal.aborted) return;
          if (!Number.isInteger(data?.id) || data.id <= 0 || !data.academic_year || !data.semester) throw new Error('Invalid active semester');
          accept(data);
        } catch (error) {
          if (controller.signal.aborted) return;
          if ((error as { response?: { status?: number } })?.response?.status === 404) {
            accept(null);
          } else if (initialCheck) {
            initialCheck = false;
            setPeriod({ semester, isLoading: false, revision, signal: scope.signal });
          }
        } finally {
          if (request === controller) request = undefined;
        }
      })();
    };

    const onLiveUpdate = (event: Event) => {
      if ((event as CustomEvent<LiveUpdateDetail>).detail?.topics.includes('settings')) check(true);
    };
    const revalidate = () => check();
    const onReconnect = () => check(true);
    window.addEventListener(LIVE_UPDATE_EVENT, onLiveUpdate);
    window.addEventListener('focus', revalidate);
    window.addEventListener('online', onReconnect);
    document.addEventListener('visibilitychange', revalidate);
    const timer = window.setInterval(revalidate, PERIOD_CHECK_INTERVAL_MS);
    check();

    return () => {
      request?.abort();
      scope.abort();
      window.clearInterval(timer);
      window.removeEventListener(LIVE_UPDATE_EVENT, onLiveUpdate);
      window.removeEventListener('focus', revalidate);
      window.removeEventListener('online', onReconnect);
      document.removeEventListener('visibilitychange', revalidate);
    };
  }, [userId]);

  return <ActiveSemesterContext.Provider value={period}>{children}</ActiveSemesterContext.Provider>;
}
