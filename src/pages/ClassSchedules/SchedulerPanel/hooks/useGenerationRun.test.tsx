import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));

vi.mock("../../../../lib/api", () => ({
  default: { get, post, patch: vi.fn() },
}));

import { GenerationRunProvider, useGenerationRun } from "./useGenerationRun";

afterEach(cleanup);

const generatedSchedule = {
  id: 501,
  semester_id: 1,
  department_id: 2,
  course_id: 20,
  section_id: 10,
  room_id: null,
  day: "Monday",
  start_time: "07:00:00",
  end_time: "10:00:00",
  mode: "on-site" as const,
  status: "draft" as const,
};

function Starter() {
  const run = useGenerationRun();

  return (
    <button
      type="button"
      onClick={() => void run.start({ year_level: 1 }, { yearLevel: 1, sectionCount: 2 })}
    >
      start
    </button>
  );
}

function Watcher() {
  const run = useGenerationRun();

  return (
    <>
      <span data-testid="status">{run.status}</span>
      <span data-testid="year">{run.meta?.yearLevel ?? "none"}</span>
      <span data-testid="section-count">{run.meta?.sectionCount ?? "none"}</span>
      <span data-testid="rows">{run.result?.schedules?.length ?? 0}</span>
      <span data-testid="error">{run.errorMessage ?? ""}</span>
      <span data-testid="provisional">
        {run.failure ? (run.failure.provisional ? "provisional" : "final") : "none"}
      </span>
    </>
  );
}

describe("useGenerationRun", () => {
  beforeEach(() => {
    localStorage.clear();
    get.mockReset();
    post.mockReset();
    get.mockImplementation((url: string) => {
      if (url === "/schedule-recommendations/active-generation-run") {
        return Promise.resolve({ data: { run: null } });
      }
      return Promise.resolve({ data: {} });
    });
  });

  it("keeps polling a queued run after the component that started it unmounts", async () => {
    post.mockResolvedValue({ data: { run_id: "run-1", generation_scope: { sections_eligible: 1 } } });
    let polls = 0;
    get.mockImplementation((url: string) => {
      if (url === "/schedule-recommendations/active-generation-run") {
        return Promise.resolve({ data: { run: null } });
      }
      if (url === "/schedule-recommendations/generation-runs/run-1") {
        polls += 1;
        return Promise.resolve({
          data:
            polls === 1
              ? { run_id: "run-1", status: "running", started_at: "2026-09-10T01:00:00Z" }
              : {
                  run_id: "run-1",
                  status: "completed",
                  result: { schedules: [generatedSchedule] },
                },
        });
      }
      return Promise.resolve({ data: {} });
    });

    const { rerender } = render(
      <GenerationRunProvider departmentId={2} semesterId={1}>
        <Starter />
        <Watcher />
      </GenerationRunProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "start" }));
    await waitFor(() => expect(screen.getByTestId("status").textContent).toBe("running"));
    expect(screen.getByTestId("section-count").textContent).toBe("1");

    // Closing the generator unmounts the starter. The run must survive it:
    // this is exactly what the in-modal poll loop used to abort.
    rerender(
      <GenerationRunProvider departmentId={2} semesterId={1}>
        <Watcher />
      </GenerationRunProvider>,
    );

    await waitFor(
      () => expect(screen.getByTestId("status").textContent).toBe("completed"),
      { timeout: 4000 },
    );
    expect(screen.getByTestId("rows").textContent).toBe("1");
    // The id is held until the result is applied or dismissed, so a reload
    // before then still finds the finished run.
    expect(localStorage.getItem("wicars.generation-run.2.1")).toBe("run-1");
  });

  it("completes a queued run whose remaining courses were plotted before it started", async () => {
    post.mockResolvedValue({ data: { run_id: "run-1" } });
    get.mockImplementation((url: string) => Promise.resolve({ data: url.endsWith("/run-1")
      ? { run_id: "run-1", status: "completed", result: { status: "nothing_to_generate", schedules: [] } }
      : { run: null } }));

    render(<GenerationRunProvider departmentId={2} semesterId={1}><Starter /><Watcher /></GenerationRunProvider>);
    fireEvent.click(screen.getByRole("button", { name: "start" }));

    await waitFor(() => expect(screen.getByTestId("status").textContent).toBe("completed"));
    expect(screen.getByTestId("rows").textContent).toBe("0");
    expect(screen.getByTestId("error").textContent).toBe("");
  });

  it("recovers an active run started before the panel was mounted", async () => {
    get.mockImplementation((url: string) => {
      if (url === "/schedule-recommendations/active-generation-run") {
        return Promise.resolve({
          data: {
            run: {
              run_id: "run-9",
              status: "running",
              year_level: 3,
              started_at: "2026-09-10T01:00:00Z",
            },
          },
        });
      }
      if (url === "/schedule-recommendations/generation-runs/run-9") {
        return Promise.resolve({
          data: { run_id: "run-9", status: "running", started_at: "2026-09-10T01:00:00Z" },
        });
      }
      return Promise.resolve({ data: {} });
    });

    render(
      <GenerationRunProvider departmentId={2} semesterId={1}>
        <Watcher />
      </GenerationRunProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("status").textContent).toBe("running"));
    expect(screen.getByTestId("year").textContent).toBe("3");
  });

  it("shows a provisional report while the run keeps searching", async () => {
    localStorage.setItem("wicars.generation-run.2.1", "run-3");
    get.mockImplementation((url: string) => {
      if (url === "/schedule-recommendations/generation-runs/run-3") {
        return Promise.resolve({
          data: {
            run_id: "run-3",
            status: "running",
            started_at: "2026-09-10T01:00:00Z",
            result: {
              error_code: "year_level_generation_failed",
              provisional: true,
              stage: "search",
              message: "No timetable yet after 20 seconds.",
              recommendations: [],
            },
          },
        });
      }
      return Promise.resolve({ data: { run: null } });
    });

    render(
      <GenerationRunProvider departmentId={2} semesterId={1}>
        <Watcher />
      </GenerationRunProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("provisional").textContent).toBe("provisional"));
    // Still running: the search goes on behind the report.
    expect(screen.getByTestId("status").textContent).toBe("running");
  });

  it("replaces a run still in progress without an idle moment, cancelling it first", async () => {
    let queuedRuns = 0;
    post.mockImplementation((url: string) =>
      url === "/schedule-recommendations/year-level-preview/queue"
        ? Promise.resolve({ data: { run_id: `run-${++queuedRuns}` } })
        : Promise.resolve({ data: {} }),
    );
    get.mockImplementation((url: string) => {
      if (url === "/schedule-recommendations/generation-runs/run-1") {
        return Promise.resolve({ data: { run_id: "run-1", status: "running" } });
      }
      if (url === "/schedule-recommendations/generation-runs/run-2") {
        return Promise.resolve({ data: { run_id: "run-2", status: "queued" } });
      }
      return Promise.resolve({ data: { run: null } });
    });

    render(
      <GenerationRunProvider departmentId={2} semesterId={1}>
        <Starter />
        <Watcher />
      </GenerationRunProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "start" }));
    await waitFor(() => expect(screen.getByTestId("status").textContent).toBe("running"));

    // A fix applied from a provisional report starts over the running search.
    fireEvent.click(screen.getByRole("button", { name: "start" }));
    // Queued at once: an idle moment showed the Review step instead of the loader.
    expect(screen.getByTestId("status").textContent).toBe("queued");

    // The old run is cancelled before the new one is queued behind it.
    await waitFor(() => expect(post.mock.calls.map(([url]) => url)).toEqual([
      "/schedule-recommendations/year-level-preview/queue",
      "/schedule-recommendations/generation-runs/run-1/cancel",
      "/schedule-recommendations/year-level-preview/queue",
    ]));
    await waitFor(() => expect(localStorage.getItem("wicars.generation-run.2.1")).toBe("run-2"));
  });

  it("cancels the active generation only when its own schedule is fully reset", async () => {
    post.mockResolvedValue({ data: { run_id: 'old-run' } });
    get.mockImplementation((url: string) => Promise.resolve({ data: url.endsWith('/old-run')
      ? { run_id: 'old-run', status: 'running' } : { run: null } }));
    render(<GenerationRunProvider departmentId={2} semesterId={1}><Starter /><Watcher /></GenerationRunProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'start' }));
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('running'));
    act(() => {
      window.dispatchEvent(new CustomEvent('schedule-workspace-reset', { detail: { departmentId: 3, semesterId: 1, isEmpty: true } }));
      window.dispatchEvent(new CustomEvent('schedule-workspace-reset', { detail: { departmentId: 2, semesterId: 1, isEmpty: false } }));
    });
    expect(screen.getByTestId('status').textContent).toBe('running');
    await act(async () => {
      window.dispatchEvent(new CustomEvent('schedule-workspace-reset', { detail: { departmentId: 2, semesterId: 1, isEmpty: true } }));
    });
    expect(screen.getByTestId('status').textContent).toBe('idle');
    expect(post).toHaveBeenCalledWith('/schedule-recommendations/generation-runs/old-run/cancel');
  });

  it("discards a generation response queued before the whole schedule was reset", async () => {
    let resolveQueue: (value: { data: { run_id: string } }) => void = () => {};
    post.mockImplementation((url: string) => url.endsWith('/queue')
      ? new Promise((resolve) => { resolveQueue = resolve; }) : Promise.resolve({ data: {} }));
    render(<GenerationRunProvider departmentId={2} semesterId={1}><Starter /><Watcher /></GenerationRunProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'start' }));
    await act(async () => {
      window.dispatchEvent(new CustomEvent('schedule-workspace-reset', { detail: { departmentId: 2, semesterId: 1, isEmpty: true } }));
      resolveQueue({ data: { run_id: 'obsolete' } });
    });
    expect(screen.getByTestId('status').textContent).toBe('idle');
    expect(localStorage.getItem('wicars.generation-run.2.1')).toBeNull();
    expect(post).toHaveBeenCalledWith('/schedule-recommendations/generation-runs/obsolete/cancel');
  });

  it("ignores a restored generation result that arrives after reset", async () => {
    let resolveRestore: (value: unknown) => void = () => {};
    get.mockImplementation(() => new Promise((resolve) => { resolveRestore = resolve; }));
    render(<GenerationRunProvider departmentId={2} semesterId={1}><Watcher /></GenerationRunProvider>);
    await act(async () => {
      window.dispatchEvent(new CustomEvent('schedule-workspace-reset', { detail: { departmentId: 2, semesterId: 1, isEmpty: true } }));
      resolveRestore({ data: { run: { run_id: 'obsolete', status: 'failed', message: 'Old warning' } } });
    });
    expect(screen.getByTestId('status').textContent).toBe('idle');
    expect(screen.getByTestId('error').textContent).toBe('');
  });

  it("cancels a running generation discovered by a restore request after reset", async () => {
    let resolveRestore: (value: unknown) => void = () => {};
    get.mockImplementation(() => new Promise((resolve) => { resolveRestore = resolve; }));
    post.mockResolvedValue({ data: {} });
    render(<GenerationRunProvider departmentId={2} semesterId={1}><Watcher /></GenerationRunProvider>);
    await act(async () => {
      window.dispatchEvent(new CustomEvent('schedule-workspace-reset', { detail: { departmentId: 2, semesterId: 1, isEmpty: true } }));
      resolveRestore({ data: { run: { run_id: 'obsolete', status: 'running' } } });
    });
    expect(screen.getByTestId('status').textContent).toBe('idle');
    expect(post).toHaveBeenCalledWith('/schedule-recommendations/generation-runs/obsolete/cancel');
    expect(localStorage.getItem('wicars.generation-run.2.1')).toBeNull();
  });

  it("reports a completed run that produced no timetable as a failure", async () => {
    localStorage.setItem("wicars.generation-run.2.1", "run-2");
    get.mockImplementation((url: string) => {
      if (url === "/schedule-recommendations/generation-runs/run-2") {
        return Promise.resolve({
          data: { run_id: "run-2", status: "completed", result: { schedules: [] } },
        });
      }
      return Promise.resolve({ data: { run: null } });
    });

    render(
      <GenerationRunProvider departmentId={2} semesterId={1}>
        <Watcher />
      </GenerationRunProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("status").textContent).toBe("failed"));
    expect(screen.getByTestId("error").textContent).toContain("without a timetable");
  });
});
