import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { scopeDemoKey } from '../../../../lib/demoAccess';
import api from "../../../../lib/api";
import { getConnectionStatus } from "../../../../lib/connectionStatus";
import type { ApiScheduleRecord } from "../types";
import {
  parseYearLevelFailurePayload,
  type AppliedStrategy,
  type GenerationAdjustment,
  type GenerationRecommendation,
  type YearLevelGenerationFailure,
} from "../GenerateSchedule/yearLevelGenerationFailure";
import type { GenerationChange } from "../GenerateSchedule/generationChanges";
import type { GenerationScope } from "../GenerateSchedule/generationTypes";
import type { UnplacedCourse } from "../GenerateSchedule/draftReview";

export type GenerationRunStatus =
  | "idle"
  | "queued"
  | "running"
  | "completed"
  | "failed";

export type GenerationResult = {
  generation_metrics?: { search_limit_reached?: boolean };
  schedules?: ApiScheduleRecord[];
  applied_strategy?: AppliedStrategy | null;
  applied_adjustments?: GenerationAdjustment[];
  generation_changes?: GenerationChange[];
  recommendations?: GenerationRecommendation[];
  status?: "complete" | "partial" | "nothing_to_generate";
  message?: string;
  section_curricula?: Record<string, number | null>;
  unplaced_courses?: UnplacedCourse[];
  /** Normalized Lecture/Laboratory Required Days this run was generated with. */
  component_required_days?: Record<string, Record<string, { lecture?: string; laboratory?: string }>>;
};

type GenerationRunRecord = {
  run_id: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled" | string;
  year_level?: number | string | null;
  result?: GenerationResult | Record<string, unknown> | null;
  error_message?: string | null;
  started_at?: string | null;
  created_at?: string | null;
};

export type GenerationRunMeta = {
  yearLevel: number;
  sectionCount: number;
};

type GenerationRunSnapshot = {
  status: GenerationRunStatus;
  runId: string | null;
  meta: GenerationRunMeta | null;
  queuedAtMs: number | null;
  serverStartedAt: string | null;
  result: GenerationResult | null;
  failure: YearLevelGenerationFailure | null;
  errorMessage: string | null;
};

const POLL_INTERVAL_MS = 1500;
const SLOW_POLL_INTERVAL_MS = 5000;
const HIDDEN_POLL_INTERVAL_MS = 10_000;

const pollDelayMs = (): number => {
  if (document.visibilityState === "hidden") return HIDDEN_POLL_INTERVAL_MS;
  return getConnectionStatus().quality === "online" ? POLL_INTERVAL_MS : SLOW_POLL_INTERVAL_MS;
};
const WORKER_STALL_HINT_MS = 20_000;

const idleSnapshot: GenerationRunSnapshot = {
  status: "idle",
  runId: null,
  meta: null,
  queuedAtMs: null,
  serverStartedAt: null,
  result: null,
  failure: null,
  errorMessage: null,
};

const isActiveStatus = (status: GenerationRunStatus) =>
  status === "queued" || status === "running";

const storageKeyFor = (departmentId: number | null, semesterId: number | null) =>
  scopeDemoKey(`wicars.generation-run.${departmentId ?? "none"}.${semesterId ?? "none"}`);

type GenerationRunContextValue = GenerationRunSnapshot & {
  isActive: boolean;
  hasUnreviewedResult: boolean;
  elapsedMs: number;
  workerStalled: boolean;
  start: (payload: unknown, meta: GenerationRunMeta) => Promise<{ scopeChangedMessage: string } | undefined>;
  markReviewed: () => void;
  clear: () => void;
  cancel: () => Promise<void>;
  /** True once this browser's own run lookup has finished. */
  restored: boolean;
  /** Re-attaches a saved run by id: reads its stored result or progress; never generates again. */
  resume: (runId: string) => Promise<void>;
};

const GenerationRunContext = createContext<GenerationRunContextValue | null>(
  null,
);

export function GenerationRunProvider({
  departmentId,
  semesterId,
  children,
}: {
  departmentId: number | null;
  semesterId: number | null;
  children: ReactNode;
}) {
  const [snapshot, setSnapshot] = useState<GenerationRunSnapshot>(idleSnapshot);
  const [reviewed, setReviewed] = useState(true);
  const [restoredKey, setRestoredKey] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const requestIdRef = useRef(0);
  const storageKey = storageKeyFor(departmentId, semesterId);

  const persistRunId = useCallback(
    (runId: string | null) => {
      try {
        if (runId) window.localStorage.setItem(storageKey, runId);
        else window.localStorage.removeItem(storageKey);
      } catch {
      }
    },
    [storageKey],
  );

  const applyRun = useCallback((run: GenerationRunRecord) => {
    if (run.status === "completed") {
      const result =
        run.result && typeof run.result === "object"
          ? (run.result as GenerationResult)
          : null;
      const schedules = Array.isArray(result?.schedules) ? result.schedules : [];
      if (schedules.length === 0 && result?.status !== "nothing_to_generate") {
        setSnapshot((current) => ({
          ...current,
          status: "failed",
          result: null,
          failure: null,
          errorMessage:
            "Generation completed without a timetable. Please generate again.",
        }));
        return;
      }
      setSnapshot((current) => ({
        ...current,
        status: "completed",
        result,
        failure: null,
        errorMessage: null,
      }));
      return;
    }

    if (run.status === "failed" || run.status === "cancelled") {
      setSnapshot((current) => ({
        ...current,
        status: "failed",
        result: null,
        failure: parseYearLevelFailurePayload(run.result),
        errorMessage: run.error_message ?? "Year-level generation failed.",
      }));
      return;
    }

    const interim = run.status === "running" ? parseYearLevelFailurePayload(run.result) : null;
    setSnapshot((current) => ({
      ...current,
      status: run.status === "running" ? "running" : "queued",
      serverStartedAt: run.started_at ?? null,
      failure: interim?.provisional ? interim : current.failure,
    }));
  }, []);

  const start = useCallback(
    async (payload: unknown, meta: GenerationRunMeta) => {
      const requestId = ++requestIdRef.current;
      const replacedRunId = isActiveStatus(snapshot.status) ? snapshot.runId : null;
      setReviewed(false);
      setSnapshot({
        ...idleSnapshot,
        status: "queued",
        meta,
        queuedAtMs: Date.now(),
      });

      try {
        if (replacedRunId) {
          persistRunId(null);
          await api
            .post(`/schedule-recommendations/generation-runs/${replacedRunId}/cancel`)
            .catch(() => undefined);
          if (requestIdRef.current !== requestId) return;
        }
        const queued = await api.post<GenerationResult & { run_id?: string; generation_scope?: GenerationScope }>(
          "/schedule-recommendations/year-level-preview/queue",
          payload,
        );
        if (requestIdRef.current !== requestId) {
          if (queued.data.run_id) {
            await api.post(`/schedule-recommendations/generation-runs/${queued.data.run_id}/cancel`).catch(() => undefined);
          }
          return;
        }
        const runId = queued.data.run_id;
        if (!runId) {
          persistRunId(null);
          setSnapshot({ ...idleSnapshot, status: "completed", result: queued.data });
          return;
        }
        persistRunId(runId);
        setSnapshot((current) => ({
          ...current,
          runId,
          meta: { ...meta, sectionCount: queued.data.generation_scope?.sections_eligible ?? meta.sectionCount },
        }));
      } catch (error: unknown) {
        if (requestIdRef.current !== requestId) return;
        const apiError = error as {
          message?: string;
          response?: { status?: number; data?: { message?: string; generation_scope?: GenerationScope } };
        };
        if (apiError.response?.status === 409 && apiError.response.data?.generation_scope) {
          persistRunId(null);
          setReviewed(true);
          setSnapshot(idleSnapshot);
          return {
            scopeChangedMessage: apiError.response.data.message ?? "The timetable changed. Review the updated course list.",
          };
        }
        setSnapshot((current) => ({
          ...current,
          status: "failed",
          failure: parseYearLevelFailurePayload(apiError.response?.data),
          errorMessage:
            apiError.response?.status === 401
              ? "Your session expired. Sign in again before generating schedules."
              : (apiError.response?.data?.message ??
                apiError.message ??
                "The generation request could not be queued."),
        }));
      }
    },
    [persistRunId, snapshot.runId, snapshot.status],
  );

  const clear = useCallback(() => {
    requestIdRef.current += 1;
    persistRunId(null);
    setReviewed(true);
    setSnapshot(idleSnapshot);
  }, [persistRunId]);

  const cancel = useCallback(async () => {
    const runId = snapshot.runId;
    const wasActive = isActiveStatus(snapshot.status);
    clear();
    if (!runId || !wasActive) return;
    try {
      await api.post(`/schedule-recommendations/generation-runs/${runId}/cancel`);
    } catch {
    }
  }, [clear, snapshot.runId, snapshot.status]);

  useEffect(() => {
    const reset = (event: Event) => {
      const detail = (event as CustomEvent<{ departmentId: number; semesterId: number; isEmpty: boolean }>).detail;
      if (detail?.isEmpty && Number(detail.departmentId) === departmentId && detail.semesterId === semesterId) void cancel();
    };
    window.addEventListener("schedule-workspace-reset", reset);
    return () => window.removeEventListener("schedule-workspace-reset", reset);
  }, [cancel, departmentId, semesterId]);

  const markReviewed = useCallback(() => setReviewed(true), []);

  const resume = useCallback(async (runId: string) => {
    if (snapshot.status !== "idle" || snapshot.runId === runId) return;
    const requestId = ++requestIdRef.current;
    try {
      const { data } = await api.get<GenerationRunRecord>(
        `/schedule-recommendations/generation-runs/${encodeURIComponent(runId)}`,
      );
      if (requestIdRef.current !== requestId) return;
      persistRunId(data.run_id);
      setReviewed(false);
      setSnapshot({
        ...idleSnapshot,
        runId: data.run_id,
        status: "queued",
        meta: data.year_level ? { yearLevel: Number(data.year_level), sectionCount: 0 } : null,
        queuedAtMs: data.created_at ? new Date(data.created_at).getTime() : Date.now(),
      });
      applyRun(data);
    } catch {
      // The run is gone or belongs to someone else: the saved form still restores without it.
    }
  }, [applyRun, persistRunId, snapshot.runId, snapshot.status]);

  useEffect(() => {
    if (departmentId === null || semesterId === null) return;
    let cancelled = false;
    const requestId = requestIdRef.current;

    const adopt = (run: GenerationRunRecord) => {
      if (cancelled) return;
      if (requestIdRef.current !== requestId) {
        if (run.status === "queued" || run.status === "running") {
          void api.post(`/schedule-recommendations/generation-runs/${run.run_id}/cancel`).catch(() => undefined);
        }
        return;
      }
      requestIdRef.current += 1;
      persistRunId(run.run_id);
      setReviewed(false);
      setSnapshot({
        ...idleSnapshot,
        runId: run.run_id,
        status: "queued",
        meta: run.year_level
          ? { yearLevel: Number(run.year_level), sectionCount: 0 }
          : null,
        queuedAtMs: run.created_at
          ? new Date(run.created_at).getTime()
          : Date.now(),
      });
      applyRun(run);
    };

    const readStoredRunId = (): string | null => {
      try {
        return window.localStorage.getItem(storageKey);
      } catch {
        return null;
      }
    };

    const restore = async () => {
      const storedRunId = readStoredRunId();

      if (storedRunId) {
        try {
          const { data } = await api.get<GenerationRunRecord>(
            `/schedule-recommendations/generation-runs/${storedRunId}`,
          );
          adopt(data);
          return;
        } catch {
          if (cancelled || requestIdRef.current !== requestId) return;
          persistRunId(null);
        }
      }

      try {
        const { data } = await api.get<{ run: GenerationRunRecord | null }>(
          "/schedule-recommendations/active-generation-run",
          { params: { department_id: departmentId, semester_id: semesterId } },
        );
        if (data.run) adopt(data.run);
      } catch {
      }
    };

    void restore().finally(() => {
      if (!cancelled) setRestoredKey(storageKey);
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [departmentId, semesterId, storageKey]);

  useEffect(() => {
    if (!snapshot.runId || !isActiveStatus(snapshot.status)) return;
    const requestId = requestIdRef.current;
    let cancelled = false;
    let inFlight = false;
    let timer = 0;

    const tick = async () => {
      timer = 0;
      inFlight = true;
      try {
        const { data } = await api.get<GenerationRunRecord>(
          `/schedule-recommendations/generation-runs/${snapshot.runId}`,
        );
        if (cancelled || requestIdRef.current !== requestId) return;
        applyRun(data);
      } catch (error: unknown) {
        if (cancelled || requestIdRef.current !== requestId) return;
        const apiError = error as { response?: { status?: number } };
        if (apiError.response?.status === 404) {
          setSnapshot((current) => ({
            ...current,
            status: "failed",
            errorMessage: "This generation run is no longer available.",
          }));
          return;
        }
      } finally {
        inFlight = false;
      }
      if (!cancelled) timer = window.setTimeout(tick, pollDelayMs());
    };

    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible" || inFlight || cancelled || timer === 0) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(tick, 0);
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    timer = window.setTimeout(tick, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [applyRun, snapshot.runId, snapshot.status]);

  const active = isActiveStatus(snapshot.status);
  useEffect(() => {
    if (!active) return;
    const tick = () => setNowMs(Date.now());
    const immediate = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(immediate);
      window.clearInterval(timer);
    };
  }, [active]);

  useEffect(() => {
    if (snapshot.status === "idle") persistRunId(null);
  }, [persistRunId, snapshot.status]);

  const elapsedMs = snapshot.queuedAtMs
    ? Math.max(0, nowMs - snapshot.queuedAtMs)
    : 0;

  const value = useMemo<GenerationRunContextValue>(
    () => ({
      ...snapshot,
      isActive: active,
      hasUnreviewedResult: snapshot.status === "completed" && !reviewed,
      elapsedMs,
      workerStalled:
        snapshot.status === "queued" &&
        snapshot.serverStartedAt === null &&
        elapsedMs > WORKER_STALL_HINT_MS,
      start,
      markReviewed,
      clear,
      cancel,
      restored: restoredKey === storageKey,
      resume,
    }),
    [active, cancel, clear, elapsedMs, markReviewed, restoredKey, resume, reviewed, snapshot, start, storageKey],
  );

  return (
    <GenerationRunContext.Provider value={value}>
      {children}
    </GenerationRunContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- The hook reads the provider context declared in this module.
export function useGenerationRun(): GenerationRunContextValue {
  const value = useContext(GenerationRunContext);
  if (!value) {
    throw new Error(
      "useGenerationRun must be used inside a GenerationRunProvider.",
    );
  }

  return value;
}
