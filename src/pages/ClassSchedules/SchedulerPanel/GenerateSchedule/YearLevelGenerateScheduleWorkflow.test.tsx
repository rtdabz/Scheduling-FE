import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode, type ReactElement } from "react";

const { get, post, scopePost, confirm, toastError } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  scopePost: vi.fn(),
  confirm: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("../../../../lib/api", () => ({
  default: {
    get,
    patch: vi.fn(),
    post: (url: string, ...args: unknown[]) => url.endsWith("/year-level-preview/scope")
      ? scopePost(url, ...args)
      : post(url, ...args),
    // Auto-saved wizard progress.
    put: vi.fn().mockResolvedValue({ data: {} }),
    delete: vi.fn().mockResolvedValue({ data: {} }),
    defaults: { baseURL: "/api" },
  },
}));

vi.mock("../../../../context/ToastContext", () => ({
  useToast: () => ({
    toast: {
      error: toastError,
      success: vi.fn(),
    },
    confirm,
  }),
}));

import YearLevelGenerateScheduleWorkflow from "./YearLevelGenerateScheduleWorkflow";
import { GenerationRunProvider } from "../hooks/useGenerationRun";
import { mapApiScheduleToItem } from "../hooks/initialDataMapper";
import { clearDataCache } from "../../../../lib/dataCache";
import { LIVE_UPDATE_EVENT } from "../../../../lib/liveUpdates";
import type { Course, ScheduleItem, Section, Semester } from "../types";

afterEach(async () => {
  cleanup();
  // Workflow Help owns a separate root, whose unmount is queued by its hook.
  await act(async () => { await Promise.resolve(); });
  vi.unstubAllGlobals();
});

// The run itself is tracked above the modal, so the wizard is always rendered
// inside its provider.
const renderWorkflow = (ui: ReactElement) =>
  render(
    <GenerationRunProvider departmentId={2} semesterId={1}>
      {ui}
    </GenerationRunProvider>,
  );

const activeSemester: Semester = {
  id: 1,
  academic_year: "2026-2027",
  semester: "1st",
  is_active: true,
};

const sections: Section[] = [
  {
    id: "10",
    name: "BSIT 1A",
    programCode: "BSIT",
    yearLevel: 1,
    semester: "1st",
    departmentId: 2,
    // The wizard will not advance past the year-level step until the cohort's
    // curriculum is settled — the course list every later step is configured
    // against is only well defined relative to one.
    curriculumId: 7,
    curriculumName: "BSIT 2026",
    semesterId: 1,
    status: "active",
  },
];

const courses: Course[] = [
  {
    id: "20",
    code: "IT 101",
    name: "Introduction to Computing",
    units: 3,
    lectureHours: 3,
    labHours: 0,
    category: "major",
    semester: "1st",
    departmentId: 2,
    yearLevel: 1,
    roomTypeRequired: "lecture",
    status: "active",
  },
];

const clickGenerate = async () => {
  const button = await screen.findByRole<HTMLButtonElement>("button", { name: /^Generate$/ });
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
};

const readyScope = {
  token: "reviewed-scope",
  sections_evaluated: 1,
  sections_with_existing_courses: 0,
  sections_eligible: 1,
  courses_excluded: 0,
  courses_remaining: 1,
  sections: [{ section_id: 10, section_name: "BSIT 1A", curriculum_id: 7, existing_course_ids: [], eligible_course_ids: [20], locked_course_ids: [] }],
};

beforeEach(() => {
  scopePost.mockReset().mockResolvedValue({ data: { generation_scope: readyScope } });
  toastError.mockClear();
});


/**
 * The wizard asks the API which curricula the department runs, and re-reads its
 * course list scoped to the one the year level follows. Both are answered the
 * same way in every test, so they live here rather than in each mock.
 */
const curriculumEndpoints = (url: string, laboratory = false) => {
  if (url === "/curriculum") {
    return Promise.resolve({
      data: [
        {
          id: 7,
          name: "BSIT 2026",
          code: "BSIT-2026",
          department_id: 2,
          program_id: null,
          effective_school_year: "2026-2027",
          status: "active",
          description: null,
          courses_count: 1,
          active_sections_count: 1,
          lifecycle: "only",
          lifecycle_label: "Active",
          created_at: "",
          updated_at: "",
        },
      ],
    });
  }

  if (url === "/courses") {
    return Promise.resolve({
      data: [
        {
          id: 20,
          course_code: "IT 101",
          course_name: "Introduction to Computing",
          units: 3,
          lecture_hours: 3,
          lab_hours: laboratory ? 1 : 0,
          course_category: "major",
          semester: "1st",
          department_id: 2,
          year_level: "1",
          room_type_required: laboratory ? "laboratory" : "lecture",
          status: "active",
        },
      ],
    });
  }

  return null;
};

describe("YearLevelGenerateScheduleWorkflow", () => {
  beforeEach(() => {
    // Skip the presentation delay in tests that do not check loading time.
    const browser: Window = window;
    const scheduleTimeout = browser.setTimeout.bind(browser);
    vi.spyOn(browser, "setTimeout").mockImplementation((callback, delay, ...args) =>
      scheduleTimeout(callback, delay === 2_500 ? 0 : delay, ...args),
    );
    localStorage.clear();
    // The generator's reference reads are cached in sessionStorage, which
    // outlives a test; each case must start cold or it would assert against
    // the previous case's responses.
    clearDataCache();
    get.mockReset();
    post.mockReset();
    get.mockImplementation((url: string) => {
      if (url === "/scheduling-settings") {
        return Promise.resolve({
          data: { forced_day_rules: [], field_course_codes: [] },
        });
      }
      if (url === "/rooms") return Promise.resolve({ data: [] });
      const curriculumResponse = curriculumEndpoints(url);
      if (curriculumResponse) return curriculumResponse;
      return Promise.resolve({ data: {} });
    });
  });

  it("opens the restored stage's real Help without resetting its draft or submitting data", async () => {
    vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const bounds = { x: 0, y: 0, top: 0, left: 0, right: 300, bottom: 60, width: 300, height: 60, toJSON: () => ({}) };
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([bounds] as unknown as DOMRectList);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(bounds);
    const draftKey = "wicars.year-level-wizard.v5.2.1";
    localStorage.setItem(draftKey, JSON.stringify({
      step: 2, yearLevel: 1, activeSectionId: "10", configs: {},
      setupDraft: { completed: true, preferredDays: ["Monday"] },
    }));
    renderWorkflow(<YearLevelGenerateScheduleWorkflow
      onClose={vi.fn()} sections={sections} courses={courses} activeSemester={activeSemester}
      departmentId={2} existingSchedules={[]} onAccepted={vi.fn()}
    />);
    // Setup Courses has no Default Settings panel any more.
    const delivery = await screen.findByRole<HTMLSelectElement>("combobox", { name: "Delivery mode for IT 101" });
    expect(screen.queryByRole("button", { name: "Default Settings" })).toBeNull();
    await waitFor(() => expect(delivery.disabled).toBe(false));
    const savedDraft = localStorage.getItem(draftKey);
    fireEvent.click(screen.getByRole("button", { name: "Open help for this generator stage" }));
    expect(await screen.findByRole("heading", { name: /Help for this generator stage/ }, { timeout: 5000 })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    expect(await screen.findByRole("heading", { name: /Review included courses and their options/ }, { timeout: 5000 })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("heading", { name: /Review included courses and their options/ })).toBeNull());
    expect(localStorage.getItem(draftKey)).toBe(savedDraft);
    expect(document.querySelector("#generator-year-level")).toBeNull();
    expect(post).not.toHaveBeenCalled();
  }, 15000);

  it("opens Help with no eligible sections instead of waiting for draft restoration forever", async () => {
    vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const bounds = new DOMRect(0, 0, 300, 60);
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([bounds] as unknown as DOMRectList);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(bounds);
    renderWorkflow(<YearLevelGenerateScheduleWorkflow
      onClose={vi.fn()} sections={[]} courses={courses} activeSemester={activeSemester}
      departmentId={2} existingSchedules={[]} onAccepted={vi.fn()}
    />);
    fireEvent.click(screen.getByRole("button", { name: "Open help for this generator stage" }));
    expect(await screen.findByRole("heading", { name: /Help for this generator stage/ }, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText(/This page is still loading/)).toBeNull();
    expect(post).not.toHaveBeenCalled();
  }, 15000);

  it.each([false, true])("shows only plotted courses in the review dialog (mixed scope: %s)", async (mixedScope) => {
    localStorage.setItem(
      "wicars.year-level-wizard.v5.2.1",
      JSON.stringify({
        step: 3,
        yearLevel: 1,
        activeSectionId: "10",
        configs: {},
        setupDraft: { completed: true },
      }),
    );
    const unplottedSection = { ...sections[0], id: "11", name: "BSIT 1B" };
    const minorCourse: Course = { ...courses[0], id: "21", code: "GEC 1", category: "minor" };
    const defaultGet = get.getMockImplementation()!;
    get.mockImplementation(async (url: string, ...args: unknown[]) => {
      const response = await defaultGet(url, ...args);
      if (url !== "/courses") return response;
      const [major] = response.data;
      return { data: [major, { ...major, id: 21, course_code: minorCourse.code, course_category: minorCourse.category }] };
    });
    scopePost.mockResolvedValue({ data: { generation_scope: {
      ...readyScope,
      sections_evaluated: mixedScope ? 2 : 1,
      sections_with_existing_courses: 1,
      sections_eligible: mixedScope ? 2 : 0,
      courses_excluded: 2,
      courses_remaining: mixedScope ? 2 : 0,
      sections: [
        { ...readyScope.sections[0], existing_course_ids: [20, 21], eligible_course_ids: mixedScope ? [22] : [] },
        ...(mixedScope ? [{ ...readyScope.sections[0], section_id: 11, section_name: unplottedSection.name }] : []),
      ],
    } } });
    const draft = {
      id: "900",
      semesterId: 1,
      departmentId: 2,
      courseId: "20",
      courseCode: "IT 101",
      courseName: "Introduction to Computing",
      courseType: "major",
      lectureUnits: 3,
      laboratoryUnits: 0,
      totalUnits: 3,
      sectionName: "BSIT 1A",
      roomName: null,
      day: "Monday",
      startTime: "07:00",
      endTime: "10:00",
      mode: "on-site",
      facultyName: null,
      facultyId: null,
      status: "draft",
      dayIndex: 0,
      startSlot: 0,
      durationSlots: 6,
      sectionId: "10",
      roomId: null,
    } as unknown as ScheduleItem;

    renderWorkflow(
      <YearLevelGenerateScheduleWorkflow
        onClose={vi.fn()}
        sections={mixedScope ? [...sections, unplottedSection] : sections}
        courses={[...courses, minorCourse]}
        activeSemester={activeSemester}
        departmentId={2}
        existingSchedules={[draft]}
        onAccepted={vi.fn()}
      />,
    );

    const opener = await screen.findByRole("button", { name: "View already plotted courses" });
    expect(screen.queryByRole("dialog", { name: "Already plotted courses" })).toBeNull();
    expect(screen.queryByTitle("Minor")).toBeNull();
    fireEvent.click(opener);

    const dialog = screen.getByRole("dialog", { name: "Already plotted courses" });
    const close = within(dialog).getByRole("button", { name: "Close already plotted courses" });
    expect(document.activeElement).toBe(close);
    expect(screen.queryByRole("region", { name: "Generation scope" })).toBeNull();
    const rows = within(dialog).getAllByRole("listitem");
    expect(rows).toHaveLength(1);
    expect(within(rows[0]).getByText("BSIT 1A")).toBeTruthy();
    const major = within(rows[0]).getByTitle("Major");
    expect(major.textContent).toContain("IT 101");
    expect(major.classList).toContain("bg-rose-50");
    const minor = within(rows[0]).getByTitle("Minor");
    expect(minor.textContent).toContain("GEC 1");
    expect(minor.classList).toContain("bg-amber-50");
    expect(within(dialog).queryByText(/Ready to generate/)).toBeNull();
    if (mixedScope) fireEvent.keyDown(close, { key: "Escape" });
    else fireEvent.click(close);
    expect(screen.queryByRole("dialog", { name: "Already plotted courses" })).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Generate" }).disabled).toBe(!mixedScope);
    expect(confirm).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it.each([0, 3_000])("waits for both the Step 2 animation and the plotted-course response (%d ms)", async (responseTime) => {
    scopePost.mockImplementation(() => new Promise((resolve) => {
      window.setTimeout(() => resolve({ data: { generation_scope: readyScope } }), responseTime);
    }));
    renderWorkflow(<YearLevelGenerateScheduleWorkflow
      onClose={vi.fn()} sections={sections} courses={courses} activeSemester={activeSemester}
      departmentId={2} existingSchedules={[]} onAccepted={vi.fn()}
    />);

    const next = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Continue/ });
    await waitFor(() => expect(next().disabled).toBe(false));
    vi.mocked(window.setTimeout).mockRestore();
    vi.useFakeTimers();
    try {
      fireEvent.click(next());
      await act(async () => { await vi.advanceTimersByTimeAsync(Math.max(2_500, responseTime) - 1); });
      expect(screen.getByRole("heading", { name: "Checking plotted courses..." })).toBeTruthy();
      expect(next().disabled).toBe(true);

      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(screen.queryByRole("heading", { name: "Checking plotted courses..." })).toBeNull();
      expect(next().disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lists plotted courses by section and offers courses still needed in Setup Courses", async () => {
    const secondSection = { ...sections[0], id: "11", name: "BSIT 1B" };
    const minorCourse: Course = { ...courses[0], id: "21", code: "GEC 1", name: "Understanding the Self", category: "minor" };
    const defaultGet = get.getMockImplementation()!;
    get.mockImplementation(async (url: string, ...args: unknown[]) => {
      const response = await defaultGet(url, ...args);
      if (url !== "/courses") return response;
      const [first] = response.data;
      return { data: [first, {
        ...first, id: 21, course_code: minorCourse.code, course_name: minorCourse.name, course_category: minorCourse.category,
      }] };
    });
    const firstCoverage = { ...readyScope.sections[0], existing_course_ids: [20, 21], eligible_course_ids: [] };
    const secondCoverage = {
      ...readyScope.sections[0],
      section_id: 11,
      section_name: secondSection.name,
      existing_course_ids: [21],
      eligible_course_ids: [20],
    };
    let finishChecking!: () => void;
    const checking = new Promise<void>((resolve) => { finishChecking = resolve; });
    scopePost.mockImplementation(async (_url, payload: { section_ids?: number[] }) => {
      await checking;
      const selected = payload.section_ids ? [firstCoverage] : [firstCoverage, secondCoverage];
      return { data: { generation_scope: {
        ...readyScope,
        sections_evaluated: selected.length,
        sections_with_existing_courses: selected.length,
        sections_eligible: selected.length - 1,
        courses_excluded: selected.length + 1,
        courses_remaining: selected.length - 1,
        sections: selected,
      } } };
    });

    renderWorkflow(<YearLevelGenerateScheduleWorkflow
      onClose={vi.fn()} sections={[...sections, secondSection]} courses={[...courses, minorCourse]}
      activeSemester={activeSemester} departmentId={2} existingSchedules={[]} onAccepted={vi.fn()}
    />);

    const next = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Continue/ });
    await waitFor(() => expect(next().disabled).toBe(false));
    fireEvent.click(next());
    const pendingHeading = await screen.findByRole("heading", { name: "Checking plotted courses..." });
    const pendingStatus = pendingHeading.closest('[role="status"]');
    expect(pendingStatus?.querySelector('svg[data-pose="checking"]')?.getAttribute("aria-hidden")).toBe("true");
    expect(next().disabled).toBe(true);
    finishChecking();

    const includePartial = await screen.findByRole<HTMLInputElement>("checkbox", { name: "Include IT 101 in generation" });
    expect(includePartial.checked).toBe(true);
    expect(screen.queryByText("Checking plotted courses...")).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Include GEC 1 in generation" })).toBeNull();
    const note = within(screen.getByRole("region", { name: "Already plotted courses" }));
    const firstRow = within(note.getByText("BSIT 1A").closest("li")!);
    const secondRow = within(note.getByText("BSIT 1B").closest("li")!);
    expect(firstRow.getByText("IT 101").classList).toContain("bg-rose-50");
    expect(secondRow.queryByText("IT 101")).toBeNull();
    expect(secondRow.getByText("GEC 1").classList).toContain("bg-amber-50");
    expect(screen.getByText(/of 1 Course included/).textContent).toContain("1 of 1");
    expect(next().disabled).toBe(false);
    fireEvent.click(includePartial);
    expect(next().disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Include IT 101 in generation" }));
    expect(next().disabled).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("radio", { name: "Selected sections" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /BSIT 1A/ }));
    fireEvent.click(next());

    const allPlottedNote = within(await screen.findByRole("region", { name: "Already plotted courses" }));
    expect(allPlottedNote.getByText("All courses are already plotted in every selected section and are excluded from generation.")).toBeTruthy();
    expect(allPlottedNote.getByText("IT 101").classList).toContain("bg-rose-50");
    expect(allPlottedNote.getByText("GEC 1").classList).toContain("bg-amber-50");
    expect(allPlottedNote.queryByText("BSIT 1B")).toBeNull();
    expect(screen.queryByRole("table", { name: "Course setup" })).toBeNull();
    expect(next().disabled).toBe(true);
    expect(post).not.toHaveBeenCalled();
  });

  it("refreshes plotted courses in Setup Courses on live timetable changes", async () => {
    const secondSection = { ...sections[0], id: "11", name: "BSIT 1B" };
    const firstCoverage = readyScope.sections[0];
    const secondCoverage = { ...firstCoverage, section_id: 11, section_name: secondSection.name };
    let firstCoursePlotted = false;
    scopePost.mockImplementation(async () => ({ data: { generation_scope: {
      ...readyScope,
      sections_evaluated: 2,
      sections_with_existing_courses: Number(firstCoursePlotted),
      sections_eligible: firstCoursePlotted ? 1 : 2,
      courses_excluded: Number(firstCoursePlotted),
      courses_remaining: firstCoursePlotted ? 1 : 2,
      sections: [
        firstCoursePlotted ? { ...firstCoverage, existing_course_ids: [20], eligible_course_ids: [] } : firstCoverage,
        secondCoverage,
      ],
    } } }));
    const plottedNotice = { name: "Already plotted courses" };
    const includeCourse = { name: "Include IT 101 in generation" };
    const refreshTimetable = () => fireEvent(window, new CustomEvent(LIVE_UPDATE_EVENT, { detail: { topics: ["schedules"] } }));

    renderWorkflow(<YearLevelGenerateScheduleWorkflow
      onClose={vi.fn()} sections={[...sections, secondSection]} courses={courses}
      activeSemester={activeSemester} departmentId={2} existingSchedules={[]} onAccepted={vi.fn()}
    />);
    const next = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Continue/ });
    await waitFor(() => expect(next().disabled).toBe(false));
    fireEvent.click(next());
    await screen.findByRole("checkbox", includeCourse);
    expect(screen.queryByRole("region", plottedNotice)).toBeNull();

    firstCoursePlotted = true;
    refreshTimetable();
    const note = within(await screen.findByRole("region", plottedNotice));
    expect(note.getByText("BSIT 1A")).toBeTruthy();
    expect(note.getByText("IT 101")).toBeTruthy();
    expect(note.queryByText("BSIT 1B")).toBeNull();
    expect(screen.getByRole<HTMLInputElement>("checkbox", includeCourse).checked).toBe(true);

    firstCoursePlotted = false;
    refreshTimetable();
    expect((await screen.findByRole<HTMLInputElement>("checkbox", includeCourse)).checked).toBe(true);
    expect(screen.queryByRole("region", plottedNotice)).toBeNull();
  });

  it.each([false, true])("shows the approval lock in Setup Courses and requires an eligible section (%s)", async (hasEditableSection) => {
    const secondSection = { ...sections[0], id: "11", name: "BSIT 1B" };
    const locked = { ...readyScope.sections[0], eligible_course_ids: [], locked_course_ids: [20] };
    const eligible = { ...readyScope.sections[0], section_id: 11, section_name: secondSection.name };
    scopePost.mockResolvedValue({ data: { generation_scope: {
      ...readyScope,
      sections_evaluated: hasEditableSection ? 2 : 1,
      sections_eligible: Number(hasEditableSection),
      courses_remaining: hasEditableSection ? 2 : 1,
      sections: hasEditableSection ? [locked, eligible] : [locked],
    } } });
    localStorage.setItem("wicars.year-level-wizard.v5.2.1", JSON.stringify({
      step: 2, yearLevel: 1, activeSectionId: "10", configs: {},
      setupDraft: { completed: true, preferredDays: ["Monday"] },
    }));

    renderWorkflow(<YearLevelGenerateScheduleWorkflow
      onClose={vi.fn()} sections={hasEditableSection ? [...sections, secondSection] : sections}
      courses={courses} activeSemester={activeSemester} departmentId={2} existingSchedules={[]} onAccepted={vi.fn()}
    />);

    await screen.findByText(/locked sections|sections locked for timetable changes/);
    const includeCourse = screen.queryByRole("checkbox", { name: "Include IT 101 in generation" });
    expect(includeCourse !== null).toBe(hasEditableSection);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /^Continue$/ }).disabled).toBe(!hasEditableSection);
  });

  it("stays on Review & Generate and refreshes the course list after a scope conflict", async () => {
    const message = "Plotted courses or section eligibility changed. Review the updated generation scope.";
    const updatedScope = {
      ...readyScope, token: "updated-scope", sections_eligible: 0, sections_with_existing_courses: 1,
      courses_remaining: 0, courses_excluded: 1,
      sections: [{ ...readyScope.sections[0], existing_course_ids: [20], eligible_course_ids: [] }],
    };
    post.mockImplementationOnce(async () => {
      scopePost.mockResolvedValue({ data: { generation_scope: updatedScope } });
      throw { response: { status: 409, data: { message, generation_scope: updatedScope } } };
    });
    localStorage.setItem("wicars.year-level-wizard.v5.2.1", JSON.stringify({
      step: 3, yearLevel: 1, activeSectionId: "10", configs: {},
      setupDraft: { completed: true, preferredDays: ["Monday"] },
    }));

    renderWorkflow(<YearLevelGenerateScheduleWorkflow
      onClose={vi.fn()} sections={sections} courses={courses} activeSemester={activeSemester}
      departmentId={2} existingSchedules={[]} onAccepted={vi.fn()}
    />);
    await clickGenerate();

    expect(await screen.findByText(message)).toBeTruthy();
    expect(await screen.findByRole("button", { name: "View already plotted courses" })).toBeTruthy();
    const stepper = screen.getByRole("navigation", { name: "Schedule generator steps" });
    expect(stepper.querySelector('[aria-current="step"]')?.textContent).toContain("Review & Generate");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /^Generate$/ }).disabled).toBe(true);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("shows ordinary generation errors in review and retries with the same configuration", async () => {
    const message = "The scheduling service is temporarily unavailable.";
    post.mockRejectedValueOnce({ response: { status: 503, data: { message } } })
      .mockResolvedValueOnce({ data: { status: "nothing_to_generate", message: "All selected courses are plotted." } });
    localStorage.setItem("wicars.year-level-wizard.v5.2.1", JSON.stringify({
      step: 3, yearLevel: 1, activeSectionId: "10", configs: {},
      setupDraft: { completed: true, preferredDays: ["Monday"] },
    }));
    renderWorkflow(<YearLevelGenerateScheduleWorkflow
      onClose={vi.fn()} sections={sections} courses={courses} activeSemester={activeSemester}
      departmentId={2} existingSchedules={[]} onAccepted={vi.fn()}
    />);

    await clickGenerate();
    expect((await screen.findByRole("alert")).textContent).toContain(message);
    const stepper = screen.getByRole("navigation", { name: "Schedule generator steps" });
    expect(stepper.querySelector('[aria-current="step"]')?.textContent).toContain("Review & Generate");

    await clickGenerate();
    expect(await screen.findByText("All selected courses are plotted.")).toBeTruthy();
    expect(screen.queryByText(message)).toBeNull();
    expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
  });

  it("shows six sections to generate when one of seven sections is fully plotted", async () => {
    const yearSections = [
      ...sections,
      ...["B", "C", "D", "E", "F", "G"].map((letter, index) => ({ ...sections[0], id: String(11 + index), name: `BSIT 1${letter}` })),
    ];
    const schedule = {
      id: 500, semester_id: 1, department_id: 2, course_id: 20, section_id: 10, room_id: null,
      day: "Monday", start_time: "07:00:00", end_time: "10:00:00", mode: "on-site", status: "draft",
    } as const;
    const scope = {
      ...readyScope,
      sections_evaluated: 7,
      sections_with_existing_courses: 1,
      sections_eligible: 6,
      courses_excluded: 1,
      courses_remaining: 6,
      sections: yearSections.map((section, index) => ({
        ...readyScope.sections[0], section_id: Number(section.id), section_name: section.name,
        existing_course_ids: index === 0 ? [20] : [], eligible_course_ids: index === 0 ? [] : [20],
      })),
    };
    scopePost.mockResolvedValue({ data: { generation_scope: scope } });
    post.mockResolvedValue({ data: { run_id: "mixed-run", generation_scope: scope } });
    const generated = yearSections.slice(1).map((section) => ({ ...schedule, id: 500 + Number(section.id), section_id: Number(section.id) }));
    let completeRun!: () => void;
    const runResponse = new Promise((resolve) => {
      completeRun = () => resolve({ data: { status: "completed", result: { schedules: generated } } });
    });
    const defaultGet = get.getMockImplementation()!;
    get.mockImplementation((url: string) => url === "/schedule-recommendations/generation-runs/mixed-run" ? runResponse : defaultGet(url));

    renderWorkflow(<YearLevelGenerateScheduleWorkflow
      onClose={vi.fn()} sections={yearSections} courses={courses} activeSemester={activeSemester}
      departmentId={2} existingSchedules={[mapApiScheduleToItem(schedule)]} onAccepted={vi.fn()}
    />);

    const description = document.getElementById("schedule-generator-description")!;
    const next = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Continue/ });
    await waitFor(() => expect(next().disabled).toBe(false));
    expect(description.textContent).not.toMatch(/7 sections/i);
    fireEvent.click(next());
    expect(description.textContent).not.toMatch(/7 sections/i);
    expect(screen.queryByText((_text, element) => element?.textContent === "7 Sections")).toBeNull();
    await waitFor(() => expect(next().disabled).toBe(false));
    fireEvent.click(next());
    await waitFor(() => expect(description.textContent).toContain("6 sections ready to generate"));

    await clickGenerate();
    const queuedHeading = await screen.findByText("Queued for the scheduler");
    const assistant = queuedHeading.closest('[role="status"]')?.querySelector("svg.wicars-assistant");
    expect(assistant?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(description.textContent).toContain("6 sections ready to generate");
    completeRun();

    const summary = (await screen.findByText(/class meetings generated/)).closest("section")!;
    expect(assistant?.isConnected).toBe(false);
    expect(description.textContent).toContain("6 sections with new classes");
    expect(within(summary).getByText(/^sections$/).textContent).toBe("6 sections");
    expect(screen.queryByRole("option", { name: "BSIT 1A" })).toBeNull();
  });

  it("flutters the assistant's hands during a queue delay and resumes typing after pickup", async () => {
    localStorage.setItem("wicars.year-level-wizard.v5.2.1", JSON.stringify({
      step: 3, yearLevel: 1, activeSectionId: "10", setupDraft: { completed: true },
    }));
    post.mockResolvedValue({ data: { run_id: "delayed-run" } });
    let status = "queued";
    const defaultGet = get.getMockImplementation()!;
    get.mockImplementation((url: string) => url === "/schedule-recommendations/generation-runs/delayed-run"
      ? Promise.resolve({ data: { run_id: "delayed-run", status } })
      : defaultGet(url));

    renderWorkflow(<YearLevelGenerateScheduleWorkflow
      onClose={vi.fn()} sections={sections} courses={courses} activeSemester={activeSemester}
      departmentId={2} existingSchedules={[]} onAccepted={vi.fn()}
    />);
    const generate = await screen.findByRole<HTMLButtonElement>("button", { name: "Generate" });
    await waitFor(() => expect(generate.disabled).toBe(false));

    vi.mocked(window.setTimeout).mockRestore();
    vi.useFakeTimers();
    try {
      fireEvent.click(generate);
      const queued = screen.getByRole("heading", { name: "Queued for the scheduler" });
      const assistant = queued.closest('[role="status"]')?.querySelector("svg.wicars-assistant");
      expect(assistant?.getAttribute("data-pose")).toBe("working");

      await act(async () => { await vi.advanceTimersByTimeAsync(21_000); });
      expect(screen.getByText(/The run has not been picked up yet/)).toBeTruthy();
      expect(assistant?.getAttribute("data-pose")).toBe("waiting");
      expect(assistant?.querySelectorAll(".wicars-assistant__open-hand")).toHaveLength(2);

      status = "running";
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(screen.getByRole("heading", { name: "Arranging classes" })).toBeTruthy();
      expect(screen.queryByText(/The run has not been picked up yet/)).toBeNull();
      expect(assistant?.getAttribute("data-pose")).toBe("working");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([false, true])("saves a queued result while the timetable refresh finishes (partial: %s)", async (partial) => {
    const roomMismatch = (room: string) => `Course PATH FIT 1 requires a 'field' room, but '${room}' is a 'lecture' room.`;
    let rejectFirstSave = !partial;
    const unplaced = {
      section_id: 10,
      section_name: "BSIT 1A",
      course_id: 21,
      course_code: "IT 102",
      reason: "No time found before the search limit.",
      meetings: [],
    };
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
    const plottedSection = { ...sections[0], id: "11", name: "BSIT 1B" };
    const plottedSchedule = mapApiScheduleToItem({ ...generatedSchedule, id: 500, section_id: 11 });
    scopePost.mockResolvedValue({ data: { generation_scope: {
      ...readyScope,
      sections_evaluated: 2,
      sections_with_existing_courses: 1,
      courses_excluded: 1,
      sections: [
        ...readyScope.sections,
        { ...readyScope.sections[0], section_id: 11, section_name: plottedSection.name, existing_course_ids: [20], eligible_course_ids: [] },
      ],
    } } });
    localStorage.setItem(
      "wicars.year-level-wizard.v5.2.1",
      JSON.stringify({
        step: 3,
        yearLevel: 1,
        activeSectionId: "10",
        configs: {
          "10": {
            courseIds: ["20"],
            locked: true,
            splitCourseIds: [],
            gecSplitCourseIds: [],
            gecSplitPatternsByCourseId: { "20": "MW" },
            modesByCourseId: { "20": "automatic" },
          },
        },
        setupDraft: {
          completed: true,
        },
      }),
    );
    get.mockImplementation((url: string) => {
      if (url === "/scheduling-settings") {
        return Promise.resolve({
          data: { forced_day_rules: [], field_course_codes: [] },
        });
      }
      if (url === "/rooms") return Promise.resolve({ data: [] });
      const curriculumResponse = curriculumEndpoints(url);
      if (curriculumResponse) return curriculumResponse;
      if (url === "/schedule-recommendations/generation-runs/run-1") {
        return Promise.resolve({
          data: {
            status: "completed",
            result: partial
              ? {
                  status: "partial",
                  schedules: [generatedSchedule],
                  unplaced_courses: [unplaced],
                  generation_metrics: { search_limit_reached: true },
                }
              : { schedules: [generatedSchedule] },
          },
        });
      }
      return Promise.resolve({ data: {} });
    });
    post.mockImplementation((url: string) => {
      if (url === "/schedule-recommendations/year-level-preview/queue") {
        return Promise.resolve({ data: { run_id: "run-1" } });
      }
      if (url === "/schedules/batch") {
        if (rejectFirstSave) {
          rejectFirstSave = false;
          const violations = ["NEE 204", "NB 1", "NEE 204"].map((room) => ({ message: roomMismatch(room) }));
          return Promise.reject({ response: { status: 422, data: { violations } } });
        }
        return Promise.resolve({ data: { schedules: [generatedSchedule] } });
      }
      if (url === "/schedule-recommendations/draft-review") {
        return Promise.resolve({
          data: { issues: [{ ...unplaced, key: "10:21", kind: "unplaced", course_name: "IT 102", problems: [unplaced.reason], options: [] }] },
        });
      }
      return Promise.reject(new Error(`Unexpected POST ${url}`));
    });
    let finishRefresh: (() => void) | undefined;
    const onAccepted = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishRefresh = resolve;
        }),
    );
    const onClose = vi.fn();
    const onSavingChange = vi.fn();

    renderWorkflow(
      <YearLevelGenerateScheduleWorkflow
        onClose={onClose}
        sections={[...sections, plottedSection]}
        courses={courses}
        activeSemester={activeSemester}
        departmentId={2}
        existingSchedules={[plottedSchedule]}
        onAccepted={onAccepted}
        onSavingChange={onSavingChange}
      />,
    );

    await clickGenerate();
    // A completed run moves the wizard to the summary step on its own.
    const summary = (await screen.findByText(/class meetings generated/)).closest("section")!;
    expect(within(summary).getByText(/^sections?$/).textContent).toBe("1 section");
    expect(screen.getByText(/1 section with new classes$/)).toBeTruthy();
    const sectionFilter = screen.getByRole("combobox", { name: "Section" });
    expect(within(sectionFilter).getAllByRole("option").map((option) => option.textContent)).toEqual(["All sections", "BSIT 1A"]);
    expect(post).toHaveBeenCalledWith(
      "/schedule-recommendations/year-level-preview/queue",
      expect.objectContaining({
        section_configs: [
          expect.objectContaining({ section_id: 10, course_ids: [20] }),
          expect.objectContaining({ section_id: 11, course_ids: [20] }),
        ],
      }),
    );
    if (partial) {
      const review = await screen.findByRole("dialog", { name: "1 Course Needs Attention" });
      expect(within(review).getByText(/The search reached its limit/)).toBeTruthy();
      expect(review.querySelector('[data-pose="frustrated"]')).toBeTruthy();
      fireEvent.click(within(review).getByRole("button", { name: "Close course review" }));
      expect(screen.queryByRole("dialog", { name: "1 Course Needs Attention" })).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole("button", { name: /Review Courses/ }));
      confirm.mockResolvedValueOnce(true);
    } else {
      expect(document.querySelector('[data-pose="frustrated"]')).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Save & View Timetable" }));
      await waitFor(() => expect(toastError).toHaveBeenCalledWith(
        "Schedule Conflict", `${roomMismatch("NEE 204")} | ${roomMismatch("NB 1")}`,
      ));
      expect(onClose).not.toHaveBeenCalled();
      onSavingChange.mockClear();
    }
    fireEvent.click(
      screen.getByRole("button", { name: "Save & View Timetable" }),
    );

    await waitFor(() => expect(onAccepted).toHaveBeenCalledWith([generatedSchedule]));
    expect(post).toHaveBeenCalledWith(
      "/schedules/batch",
      expect.objectContaining({
        operations: [
          expect.objectContaining({ section_id: 10, course_id: 20 }),
        ],
        preserve_existing: true,
        expected_active_semester_id: 1,
      }),
    );
    // The wizard leaves after the schedules have been saved.
    expect(onClose).toHaveBeenCalledOnce();
    // The timetable behind the closed wizard shows the save as in progress
    // until the refresh lands.
    expect(onSavingChange).toHaveBeenCalledWith(true);
    expect(onSavingChange).not.toHaveBeenCalledWith(false);

    finishRefresh?.();
    await waitFor(() => expect(onSavingChange).toHaveBeenLastCalledWith(false));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each(["final", "provisional", "provisional without a blocking section"] as const)(
    "reacts to a %s report and offers fixes only when the run finishes",
    async (kind) => {
      localStorage.setItem(
        "wicars.year-level-wizard.v5.2.1",
        JSON.stringify({
          step: 3,
          yearLevel: 1,
          activeSectionId: "10",
          configs: {
            "10": {
              courseIds: ["20"],
              locked: true,
              splitCourseIds: [],
              gecSplitCourseIds: [],
              gecSplitPatternsByCourseId: {},
              modesByCourseId: { "20": "automatic" },
            },
          },
          setupDraft: { completed: true },
        }),
      );
      const report = {
        error_code: "year_level_generation_failed",
        stage: "search",
        message: "No year-level timetable satisfies all section constraints.",
        bottleneck: {
          type: "limited_rooms",
          section_id: 10,
          section_name: "BSIT 1A",
          course_id: 20,
          course_code: "IT 101",
          detected_cause: "IT 101 ran out of free classroom time.",
          iterations: 40,
          search_limit_reached: false,
        },
        attempts: [],
        recommendations: [
          {
            id: "delivery-online-10-20",
            title: "Move IT 101 online",
            detected_cause: "IT 101 ran out of free classroom time.",
            suggested_adjustment: "",
            section_id: 10,
            section_name: "BSIT 1A",
            course_id: 20,
            course_code: "IT 101",
            impact: "medium",
            adjustments: [
              {
                type: "set_delivery_mode",
                section_id: 10,
                course_id: 20,
                value: "online",
                section_name: "BSIT 1A",
                course_code: "IT 101",
              },
            ],
          },
        ],
      };
      get.mockImplementation((url: string) => {
        if (url === "/scheduling-settings") {
          return Promise.resolve({
            data: { forced_day_rules: [], field_course_codes: [] },
          });
        }
        if (url === "/rooms") return Promise.resolve({ data: [] });
        const curriculumResponse = curriculumEndpoints(url);
        if (curriculumResponse) return curriculumResponse;
        if (url === "/schedule-recommendations/generation-runs/run-1") {
          // A provisional report arrives while its run is still searching.
          return Promise.resolve({
            data:
              kind === "final"
                ? { run_id: "run-1", status: "failed", result: report }
                : {
                    run_id: "run-1",
                    status: "running",
                    result: {
                      ...report,
                      provisional: true,
                      bottleneck: kind === "provisional" ? report.bottleneck : null,
                    },
                  },
          });
        }
        if (url === "/schedule-recommendations/generation-runs/run-2") {
          return Promise.resolve({
            data: { run_id: "run-2", status: "queued" },
          });
        }
        return Promise.resolve({ data: {} });
      });
      let queuedRuns = 0;
      post.mockImplementation((url: string) =>
        url === "/schedule-recommendations/year-level-preview/queue"
          ? Promise.resolve({ data: { run_id: `run-${++queuedRuns}` } })
          : url === "/schedule-recommendations/generation-runs/run-1/cancel"
            ? Promise.resolve({ data: {} })
            : Promise.reject(new Error(`Unexpected POST ${url}`)),
      );

      renderWorkflow(
        <YearLevelGenerateScheduleWorkflow
          onClose={vi.fn()}
          sections={sections}
          courses={courses}
          activeSemester={activeSemester}
          departmentId={2}
          existingSchedules={[]}
          onAccepted={vi.fn()}
        />,
      );

      await clickGenerate();
      if (kind !== "final") {
        const heading = await screen.findByRole("heading", { name: "Still searching for a timetable" });
        const status = heading.closest('[role="status"]');
        expect(status?.querySelector("svg.wicars-assistant")?.getAttribute("data-pose"))
          .toBe(kind === "provisional" ? "confused" : "working");
        const thought = status?.querySelector("blockquote");
        if (kind === "provisional") {
          expect(thought?.textContent).toContain("I’m having trouble scheduling BSIT 1A.");
          expect(thought?.textContent).toContain(report.bottleneck.detected_cause);
          expect(screen.queryByText(report.message)).toBeNull();
        } else {
          expect(thought).toBeNull();
          expect(screen.getByText(report.message)).toBeTruthy();
        }
        expect(
          screen.queryByRole("button", { name: /Apply Online/ }),
        ).toBeNull();
        expect(screen.queryByText("No timetable yet")).toBeNull();
        return;
      }
      const applyOnline = await screen.findByRole("button", { name: "Apply Online to IT 101 · BSIT 1A" });
      expect(screen.queryByText(/class meetings generated/)).toBeNull();
      fireEvent.click(applyOnline);

      // The loader replaces the panel in the same update: never the Review
      // step's plan, never the empty summary. A still-searching run used to be
      // cancelled first, leaving the wizard idle on Review until it was.
      expect(screen.getByText("Queued for the scheduler")).toBeTruthy();
      expect(screen.queryByText("Course plan")).toBeNull();
      expect(screen.queryByText(/class meetings generated/)).toBeNull();
      expect(screen.queryByRole("button", { name: /Apply Online/ })).toBeNull();

      await waitFor(() =>
        expect(post).toHaveBeenLastCalledWith(
          "/schedule-recommendations/year-level-preview/queue",
          expect.objectContaining({
            section_configs: [
              expect.objectContaining({
                delivery_modes_by_course_id: {},
              }),
            ],
            selected_adjustments: [expect.objectContaining({
              type: "set_delivery_mode", section_id: 10, course_id: 20, value: "online",
            })],
          }),
        ),
      );
      expect(screen.getByText("Queued for the scheduler")).toBeTruthy();
      // A finished run has nothing left to stop.
      expect(
        post.mock.calls.some(
          ([url]) =>
            url === "/schedule-recommendations/generation-runs/run-1/cancel",
        ),
      ).toBe(false);
    },
  );

  it.each([
    { type: "add_preferred_day", value: "Tuesday", action: "Add Tuesday", applyAll: false },
    { type: "enable_friday_saturday_split", value: null, action: "Allow Fri + Sat", applyAll: false },
    { type: "add_preferred_day", value: "Tuesday", action: "Add Tuesday", applyAll: true },
    { type: "enable_friday_saturday_split", value: null, action: "Allow Fri + Sat", applyAll: true },
  ] as const)(
    "applies $type after a selected-sections run (Apply all: $applyAll)",
    async ({ type, value, action, applyAll }) => {
      const draftKey = "wicars.year-level-wizard.v5.2.1";
      const twoSections = [sections[0], { ...sections[0], id: "11", name: "BSIT 1B" }];
      localStorage.setItem(draftKey, JSON.stringify({
        step: 3, yearLevel: 1, activeSectionId: "10", targetSectionIds: ["10"],
        setupDraft: { completed: true, preferredDays: ["Monday", "Wednesday"] },
      }));
      const yearLevelAdjustment = { type, section_id: 10, course_id: 0, value, section_name: "", course_code: "" };
      const courseAdjustment = { type: "set_delivery_mode", section_id: 10, course_id: 20, value: "online", section_name: "BSIT 1A", course_code: "IT 101" };
      const recommendation = {
        id: type === "add_preferred_day" ? "add-preferred-day-tuesday" : "strategy-allow_friday_saturday_split",
        title: action, detected_cause: "The run needs more available days.", suggested_adjustment: "Generate again.",
        section_id: null, section_name: null, course_id: null, course_code: null, impact: "medium",
        adjustments: [yearLevelAdjustment],
      };
      const report = {
        error_code: "year_level_generation_failed", stage: "search", message: "No complete timetable was found.",
        bottleneck: null, attempts: [],
        recommendations: [recommendation, ...(applyAll ? [{
          ...recommendation, id: "delivery-online-10-20", title: "Move IT 101 online",
          section_id: 10, section_name: "BSIT 1A", course_id: 20, course_code: "IT 101",
          adjustments: [courseAdjustment],
        }] : [])],
      };
      const originalGet = get.getMockImplementation();
      get.mockImplementation((url: string) => {
        if (url === "/schedule-recommendations/generation-runs/run-1") {
          return Promise.resolve({ data: { run_id: "run-1", status: "failed", result: report } });
        }
        if (url === "/schedule-recommendations/generation-runs/run-2") {
          return Promise.resolve({ data: { run_id: "run-2", status: "queued" } });
        }
        return originalGet?.(url);
      });
      let queuedRuns = 0;
      post.mockImplementation((url: string) => url === "/schedule-recommendations/year-level-preview/queue"
        ? Promise.resolve({ data: { run_id: `run-${++queuedRuns}` } })
        : Promise.reject(new Error(`Unexpected POST ${url}`)));
      renderWorkflow(<YearLevelGenerateScheduleWorkflow
        onClose={vi.fn()} sections={twoSections} courses={courses} activeSemester={activeSemester}
        departmentId={2} existingSchedules={[]} onAccepted={vi.fn()}
      />);
      await clickGenerate();
      const apply = await screen.findByRole("button", { name: applyAll ? /^Apply all/ : `${action} to Year level` });
      const originalPayload = structuredClone(post.mock.calls[0][1]);
      expect(originalPayload.section_ids).toEqual([10]);
      expect(originalPayload.section_configs).toHaveLength(1);
      expect(originalPayload.section_configs[0]).toMatchObject({
        section_id: 10, allowed_days: ["Monday", "Wednesday"],
        allow_friday_saturday_split: false, delivery_modes_by_course_id: {},
      });
      const originalOtherConfig = JSON.parse(localStorage.getItem(draftKey) ?? "{}").configs["11"];
      expect(originalOtherConfig).toBeDefined();
      fireEvent.click(apply);
      await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
      expect(post).toHaveBeenLastCalledWith("/schedule-recommendations/year-level-preview/queue", expect.objectContaining({
        ...originalPayload, selected_adjustments: applyAll ? [yearLevelAdjustment, courseAdjustment] : [yearLevelAdjustment],
      }));
      await waitFor(() => {
        const saved = JSON.parse(localStorage.getItem(draftKey) ?? "{}");
        expect(saved.targetSectionIds).toEqual(["10"]);
        expect(saved.configs["11"]).toEqual(originalOtherConfig);
        expect(saved.setupDraft.preferredDays).toEqual(type === "add_preferred_day"
          ? ["Monday", "Tuesday", "Wednesday"] : ["Monday", "Wednesday"]);
        expect(saved.setupDraft.courseDefaults.allowFridaySaturdaySplit).toBe(type === "enable_friday_saturday_split");
        expect(saved.configs["10"].modesByCourseId["20"]).toBe(applyAll ? "online" : "automatic");
      });
    },
  );

  it("serves the reference data from cache when the generator is reopened", async () => {
    const countGets = (url: string) =>
      get.mock.calls.filter((call) => call[0] === url).length;

    const open = () =>
      renderWorkflow(
        <YearLevelGenerateScheduleWorkflow
          onClose={vi.fn()}
          sections={sections}
          courses={courses}
          activeSemester={activeSemester}
          departmentId={2}
          existingSchedules={[]}
          onAccepted={vi.fn()}
        />,
      );

    open();
    // Wait until the first open has finished its reads.
    await waitFor(() => expect(countGets("/curriculum")).toBe(1));
    await waitFor(() => expect(countGets("/courses")).toBe(1));
    await waitFor(() => expect(countGets("/scheduling-settings")).toBe(1));
    await waitFor(() => expect(countGets("/rooms")).toBe(1));

    // Closing the generator unmounts it; reopening must not refetch any of it.
    cleanup();
    open();
    await screen.findByLabelText("Year level");

    expect(countGets("/curriculum")).toBe(1);
    expect(countGets("/courses")).toBe(1);
    expect(countGets("/scheduling-settings")).toBe(1);
    expect(countGets("/rooms")).toBe(1);
  });

  it("keeps the saved field requirement and sends every curriculum course", async () => {
    // Regression: the course list reached the API as just the field courses,
    // so a year level generated PATH FIT and ROTC and dropped every major and
    // minor. With nothing unchecked in Setup Courses, all of them must be sent.
    scopePost.mockResolvedValue({ data: { generation_scope: {
      ...readyScope,
      courses_remaining: 2,
      sections: [{ ...readyScope.sections[0], eligible_course_ids: [20, 21] }],
    } } });
    get.mockImplementation((url: string) => {
      if (url === "/scheduling-settings") {
        return Promise.resolve({
          data: {
            forced_day_rules: [],
            field_course_assignment_enabled: true,
            field_course_codes: ["PATH FIT 1"],
            field_course_options: [
              {
                id: 21,
                code: "PATH FIT 1",
                name: "Movement Competency Training",
              },
            ],
            preferred_room_options: [
              { id: 7, room_code: "NEE 204", room_type: "lecture" },
              { id: 8, room_code: "FIELD", room_type: "field" },
            ],
          },
        });
      }
      if (url === "/rooms") return Promise.resolve({ data: [] });
      if (url === "/curriculum") return curriculumEndpoints(url);
      if (url === "/courses") {
        return Promise.resolve({
          data: [
            {
              id: 20,
              course_code: "IT 101",
              course_name: "Introduction to Computing",
              units: 3,
              lecture_hours: 3,
              lab_hours: 0,
              course_category: "major",
              semester: "1st",
              department_id: 2,
              year_level: "1",
              room_type_required: "lecture",
              status: "active",
            },
            {
              id: 21,
              course_code: "PATH FIT 1",
              course_name: "Movement Competency Training",
              units: 2,
              lecture_hours: 2,
              lab_hours: 0,
              course_category: "minor",
              semester: "1st",
              department_id: 2,
              year_level: "1",
              room_type_required: "lecture",
              status: "active",
            },
          ],
        });
      }
      // The run stays queued: this test only asserts what was submitted.
      if (url === "/schedule-recommendations/generation-runs/run-2") {
        return Promise.resolve({ data: { run_id: "run-2", status: "queued" } });
      }
      return Promise.resolve({ data: {} });
    });
    post.mockImplementation((url: string) => {
      if (url === "/schedule-recommendations/year-level-preview/queue") {
        return Promise.resolve({ data: { run_id: "run-2" } });
      }
      return Promise.reject(new Error(`Unexpected POST ${url}`));
    });

    renderWorkflow(
      <YearLevelGenerateScheduleWorkflow
        onClose={vi.fn()}
        sections={sections}
        courses={courses}
        activeSemester={activeSemester}
        departmentId={2}
        existingSchedules={[]}
        onAccepted={vi.fn()}
      />,
    );

    const continueButton = screen.getByRole("button", { name: /^Continue/ });
    await waitFor(() => expect((continueButton as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(continueButton);

    const fieldRow = (await screen.findByText("PATH FIT 1")).closest("tr")!;
    fireEvent.click(within(fieldRow).getByRole("button", { name: /^Configure$/ }));
    const preferredRoom = screen.getByLabelText(/Preferred Room/i);
    expect(within(preferredRoom).getAllByRole("option").map((option) => option.textContent))
      .toEqual(["No preference", "FIELD"]);
    fireEvent.click(screen.getByRole("button", { name: /Apply Configuration/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Continue/ }));

    await clickGenerate();

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/schedule-recommendations/year-level-preview/queue",
        expect.objectContaining({
          rule_overrides: expect.objectContaining({ field_course_codes: ["PATH FIT 1"] }),
          section_configs: [
            expect.objectContaining({
              section_id: 10,
              course_ids: expect.arrayContaining([20, 21]),
            }),
          ],
        }),
      ),
    );
  });

  it("leaves an unchecked course out of the run and sends the Friday + Saturday default", async () => {
    scopePost.mockImplementation(async (_url, payload: { section_configs: { course_ids: number[] }[] }) => {
      const courseIds = payload.section_configs[0].course_ids;
      return { data: { generation_scope: {
        ...readyScope,
        courses_remaining: courseIds.length,
        sections: [{ ...readyScope.sections[0], eligible_course_ids: courseIds }],
      } } };
    });
    get.mockImplementation((url: string) => {
      if (url === "/scheduling-settings") {
        return Promise.resolve({
          data: { forced_day_rules: [], field_course_codes: ["PATH FIT 1"] },
        });
      }
      if (url === "/rooms") return Promise.resolve({ data: [] });
      if (url === "/curriculum") return curriculumEndpoints(url);
      if (url === "/courses") {
        return Promise.resolve({
          data: [
            {
              id: 20,
              course_code: "IT 101",
              course_name: "Introduction to Computing",
              units: 3,
              lecture_hours: 3,
              lab_hours: 0,
              course_category: "major",
              semester: "1st",
              department_id: 2,
              year_level: "1",
              room_type_required: "lecture",
              status: "active",
            },
            {
              id: 21,
              course_code: "PATH FIT 1",
              course_name: "Movement Competency Training",
              units: 2,
              lecture_hours: 2,
              lab_hours: 0,
              course_category: "minor",
              semester: "1st",
              department_id: 2,
              year_level: "1",
              room_type_required: "field",
              status: "active",
            },
          ],
        });
      }
      if (url === "/schedule-recommendations/generation-runs/run-2") {
        return Promise.resolve({ data: { run_id: "run-2", status: "queued" } });
      }
      return Promise.resolve({ data: {} });
    });
    post.mockImplementation((url: string) =>
      url === "/schedule-recommendations/year-level-preview/queue"
        ? Promise.resolve({ data: { run_id: "run-2" } })
        : Promise.reject(new Error(`Unexpected POST ${url}`)),
    );

    renderWorkflow(
      <YearLevelGenerateScheduleWorkflow
        onClose={vi.fn()}
        sections={sections}
        courses={courses}
        activeSemester={activeSemester}
        departmentId={2}
        existingSchedules={[]}
        onAccepted={vi.fn()}
      />,
    );

    const continueButton = screen.getByRole("button", { name: /^Continue/ });
    await waitFor(() =>
      expect((continueButton as HTMLButtonElement).disabled).toBe(false),
    );
    // Friday + Saturday pairing sits under the Preferred Days in Step 1.
    const pairSwitch = screen.getByRole("switch", {
      name: "Allow Friday and Saturday as Paired Days",
    });
    expect(pairSwitch.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(pairSwitch);
    expect(pairSwitch.getAttribute("aria-checked")).toBe("true");
    // Saved per department, apart from the draft an accepted year level wipes,
    // so the next year level opens with the same choice.
    expect(
      JSON.parse(
        localStorage.getItem("wicars.generator-course-defaults.v1.2") ?? "{}",
      ),
    ).toMatchObject({ allowFridaySaturdaySplit: true });
    fireEvent.click(continueButton);

    // A field course used to be re-added to every run whatever was chosen.
    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: "Include PATH FIT 1 in generation",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Continue/ }));
    await clickGenerate();

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/schedule-recommendations/year-level-preview/queue",
        expect.objectContaining({
          section_configs: [
            expect.objectContaining({
              section_id: 10,
              course_ids: [20],
              allow_friday_saturday_split: true,
            }),
          ],
        }),
      ),
    );
  });

  describe("keeps the year level it is working on", () => {
    const twoYears: Section[] = [
      sections[0],
      { ...sections[0], id: "30", name: "BSIT 3A", yearLevel: 3 },
    ];
    const draftKey = "wicars.year-level-wizard.v5.2.1";
    const mockReads = (activeRun: Record<string, unknown> | null = null) =>
      get.mockImplementation((url: string) => {
        if (url === "/scheduling-settings") {
          return Promise.resolve({
            data: { forced_day_rules: [], field_course_codes: [] },
          });
        }
        if (url === "/schedule-recommendations/active-generation-run") {
          return Promise.resolve({ data: { run: activeRun } });
        }
        if (url.startsWith("/schedule-recommendations/generation-runs/")) {
          return Promise.resolve({ data: activeRun });
        }
        return curriculumEndpoints(url) ?? Promise.resolve({ data: [] });
      });
    const workflow = (list: Section[]) => (
      <YearLevelGenerateScheduleWorkflow
        onClose={vi.fn()}
        sections={list}
        courses={courses}
        activeSemester={activeSemester}
        departmentId={2}
        existingSchedules={[]}
        onAccepted={vi.fn()}
      />
    );
    const withProvider = (ui: ReactElement) => (
      <GenerationRunProvider departmentId={2} semesterId={1}>
        {ui}
      </GenerationRunProvider>
    );
    const yearPicker = () =>
      screen.getByRole("combobox", { name: "Year level" }) as HTMLSelectElement;

    it("when the sections list is refreshed after a save", async () => {
      mockReads();
      const { rerender } = render(withProvider(workflow(twoYears)));
      fireEvent.change(yearPicker(), { target: { value: "3" } });
      expect(yearPicker().value).toBe("3");

      // Saving a year level deletes the draft, then refreshes the list: the
      // same years in a new array. That used to send the wizard to year 1.
      localStorage.removeItem(draftKey);
      rerender(
        withProvider(workflow(twoYears.map((section) => ({ ...section })))),
      );

      await waitFor(() => expect(yearPicker().value).toBe("3"));
    });

    it("when it opens before the sections have loaded", async () => {
      mockReads();
      localStorage.setItem(
        draftKey,
        JSON.stringify({ step: 1, yearLevel: 3, configs: {}, setupDraft: {} }),
      );
      const { rerender } = render(withProvider(workflow([])));

      rerender(withProvider(workflow(twoYears)));

      await waitFor(() => expect(yearPicker().value).toBe("3"));
      expect(JSON.parse(localStorage.getItem(draftKey) ?? "{}").yearLevel).toBe(
        3,
      );
    });

    it("keeps a per-section run's sections when the wizard is closed and reopened", async () => {
      mockReads();
      const twoSections: Section[] = [
        sections[0],
        { ...sections[0], id: "11", name: "BSIT 1B" },
      ];
      const existing = [
        {
          id: "900",
          sectionId: "10",
          courseId: "20",
          semesterId: "1",
          status: "draft",
          day: "Monday",
          startTime: "08:00",
          endTime: "09:30",
        },
      ] as unknown as ScheduleItem[];
      // StrictMode, as the app runs in development: effects run twice on
      // mount, which is when the restored draft used to be overwritten.
      const opened = (open: boolean) => (
        <StrictMode>
          {withProvider(
            open ? (
              <YearLevelGenerateScheduleWorkflow
                onClose={vi.fn()}
                sections={twoSections}
                courses={courses}
                activeSemester={activeSemester}
                departmentId={2}
                existingSchedules={existing}
                onAccepted={vi.fn()}
              />
            ) : (
              <></>
            ),
          )}
        </StrictMode>
      );
      const selectedMode = () =>
        screen.getByRole("radio", { name: "Selected sections" });

      const { rerender } = render(opened(true));
      fireEvent.click(
        await screen.findByRole("radio", { name: "Selected sections" }),
      );
      expect(selectedMode().getAttribute("aria-checked")).toBe("true");
      const firstSection = () => screen.getByRole("checkbox", { name: /BSIT 1A/ }) as HTMLInputElement;
      const secondSection = () => screen.getByRole("checkbox", { name: /BSIT 1B/ }) as HTMLInputElement;
      expect(firstSection().checked).toBe(false);
      expect(secondSection().checked).toBe(false);
      fireEvent.click(secondSection());
      fireEvent.click(selectedMode());
      expect(secondSection().checked).toBe(true);

      rerender(opened(false));
      rerender(opened(true));

      await waitFor(() =>
        expect(selectedMode().getAttribute("aria-checked")).toBe("true"),
      );
      expect(
        JSON.parse(localStorage.getItem(draftKey) ?? "{}").targetSectionIds,
      ).toEqual(["11"]);
      expect(firstSection().checked).toBe(false);
      expect(secondSection().checked).toBe(true);
      fireEvent.click(screen.getByRole("radio", { name: "Whole year level" }));
      fireEvent.click(selectedMode());
      expect(firstSection().checked).toBe(false);
      expect(secondSection().checked).toBe(false);
    });

    it("keeps whole-year scope available when some sections are approved", async () => {
      mockReads();
      const threeSections: Section[] = [
        sections[0],
        { ...sections[0], id: "11", name: "BSIT 1B" },
        { ...sections[0], id: "12", name: "BSIT 1C" },
      ];
      const approved = (id: string, sectionId: string) => ({
        id,
        sectionId,
        courseId: "20",
        semesterId: "1",
        status: "approved",
        day: "Monday",
        startTime: "08:00",
        endTime: "09:30",
      });
      const existing = [approved("900", "10"), approved("901", "11")] as unknown as ScheduleItem[];
      render(
        withProvider(
          <YearLevelGenerateScheduleWorkflow
            onClose={vi.fn()}
            sections={threeSections}
            courses={courses}
            activeSemester={activeSemester}
            departmentId={2}
            existingSchedules={existing}
            onAccepted={vi.fn()}
          />,
        ),
      );

      const wholeYear = await screen.findByRole<HTMLButtonElement>("radio", { name: "Whole year level" });
      expect(wholeYear.disabled).toBe(false);
      expect(wholeYear.getAttribute("aria-checked")).toBe("true");

      fireEvent.click(screen.getByRole("radio", { name: "Selected sections" }));
      const box = (name: RegExp) => screen.getByRole<HTMLButtonElement>("checkbox", { name });
      expect(box(/BSIT 1C/).disabled).toBe(false);
      expect(box(/BSIT 1A/).disabled).toBe(true);
      expect(box(/BSIT 1B/).disabled).toBe(true);
    });

    it("while a run for another year level is in progress", async () => {
      mockReads({
        run_id: "run-9",
        status: "running",
        year_level: 3,
        created_at: new Date().toISOString(),
      });
      render(withProvider(workflow(twoYears)));

      // The wizard's header names the run's year, not the first year level.
      const header = (year: string) => (_: string, element: Element | null) =>
        element?.tagName === "P" &&
        (element.textContent ?? "").includes(`BSIT ${year} year`);
      expect(
        (await screen.findAllByText(header("3rd"))).length,
      ).toBeGreaterThan(0);
      expect(screen.queryAllByText(header("1st"))).toHaveLength(0);
    });
  });

  it("opens every year level with the saved Friday + Saturday pairing, even without a draft", async () => {
    // An accepted year level wipes the wizard draft; the defaults survive it.
    localStorage.setItem(
      "wicars.generator-course-defaults.v1.2",
      JSON.stringify({ allowFridaySaturdaySplit: true }),
    );
    get.mockImplementation((url: string) => {
      if (url === "/scheduling-settings") {
        return Promise.resolve({
          data: { forced_day_rules: [], field_course_codes: [] },
        });
      }
      if (url === "/rooms") return Promise.resolve({ data: [] });
      if (url === "/curriculum") return curriculumEndpoints(url);
      if (url === "/courses") {
        return Promise.resolve({
          data: [
            {
              id: 20,
              course_code: "IT 101",
              course_name: "Introduction to Computing",
              units: 3,
              lecture_hours: 3,
              lab_hours: 0,
              course_category: "major",
              semester: "1st",
              department_id: 2,
              year_level: "1",
              room_type_required: "lecture",
              status: "active",
            },
          ],
        });
      }
      if (url === "/schedule-recommendations/generation-runs/run-3") {
        return Promise.resolve({ data: { run_id: "run-3", status: "queued" } });
      }
      return Promise.resolve({ data: {} });
    });
    post.mockImplementation((url: string) =>
      url === "/schedule-recommendations/year-level-preview/queue"
        ? Promise.resolve({ data: { run_id: "run-3" } })
        : Promise.reject(new Error(`Unexpected POST ${url}`)),
    );

    renderWorkflow(
      <YearLevelGenerateScheduleWorkflow
        onClose={vi.fn()}
        sections={sections}
        courses={courses}
        activeSemester={activeSemester}
        departmentId={2}
        existingSchedules={[]}
        onAccepted={vi.fn()}
      />,
    );

    const continueButton = screen.getByRole("button", { name: /^Continue/ });
    await waitFor(() =>
      expect((continueButton as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(continueButton);
    await screen.findByRole("checkbox", {
      name: "Include IT 101 in generation",
    });
    fireEvent.click(screen.getByRole("button", { name: /^Continue/ }));
    await clickGenerate();

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/schedule-recommendations/year-level-preview/queue",
        expect.objectContaining({
          section_configs: [
            expect.objectContaining({ allow_friday_saturday_split: true }),
          ],
        }),
      ),
    );
  });

  it.each(["lecture", "field"] as const)("sends the Configure panel's %s room with the run and no duration", async (roomType) => {
    get.mockImplementation((url: string) => {
      if (url === "/scheduling-settings") {
        return Promise.resolve({
          data: {
            forced_day_rules: [],
            field_course_codes: [],
            preferred_room_options: [
              {
                id: 7,
                room_code: roomType === "field" ? "FIELD" : "LEC 7",
                room_type: roomType,
                building: "Main",
              },
            ],
          },
        });
      }
      if (url === "/rooms") return Promise.resolve({ data: [] });
      if (url === "/schedule-recommendations/generation-runs/run-3") {
        return Promise.resolve({ data: { run_id: "run-3", status: "queued" } });
      }
      const curriculumResponse = curriculumEndpoints(url, roomType === "field");
      if (curriculumResponse) return curriculumResponse;
      return Promise.resolve({ data: {} });
    });
    post.mockImplementation((url: string) => {
      if (url === "/schedule-recommendations/year-level-preview/queue") {
        return Promise.resolve({ data: { run_id: "run-3" } });
      }
      return Promise.reject(new Error(`Unexpected POST ${url}`));
    });

    renderWorkflow(
      <YearLevelGenerateScheduleWorkflow
        onClose={vi.fn()}
        sections={sections}
        courses={roomType === "field"
          ? courses.map((course) => ({ ...course, labHours: 1, roomTypeRequired: "laboratory" }))
          : courses}
        activeSemester={activeSemester}
        departmentId={2}
        existingSchedules={[]}
        onAccepted={vi.fn()}
      />,
    );

    const continueToSetup = screen.getByRole("button", { name: /^Continue/ });
    await waitFor(() =>
      expect((continueToSetup as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(continueToSetup);

    fireEvent.click(await screen.findByRole("button", { name: /^Configure$/ }));
    expect(screen.queryByLabelText(/Duration in hours/i)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Preferred Room/i), {
      target: { value: "7" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Apply Configuration/i }),
    );

    const continueToReview = screen.getByRole("button", { name: /^Continue/ });
    await waitFor(() =>
      expect((continueToReview as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(continueToReview);
    await clickGenerate();

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/schedule-recommendations/year-level-preview/queue",
        expect.objectContaining({
          section_configs: [
            expect.objectContaining({
              section_id: 10,
              preferred_rooms_by_course_id: { 20: 7 },
              ...(roomType === "field" ? { delivery_modes_by_course_id: { 20: "field" } } : {}),
            }),
          ],
        }),
      ),
    );
    const sent = post.mock.calls.find(([url]) => url === "/schedule-recommendations/year-level-preview/queue")?.[1];
    expect(sent.section_configs[0]).not.toHaveProperty("duration_minutes_by_course_id");
    expect(sent.section_configs[0]).not.toHaveProperty("component_minutes_by_course_id");
  });

  it("renders the four-step workflow and restores the selected mode when returning to Setup Courses", async () => {
    const onClose = vi.fn();
    const { container } = renderWorkflow(
      <YearLevelGenerateScheduleWorkflow
        onClose={onClose}
        sections={sections}
        courses={courses}
        activeSemester={activeSemester}
        departmentId={2}
        existingSchedules={[]}
        onAccepted={vi.fn()}
      />,
    );

    // One stepper, at the top, with the four named steps.
    const stepper = screen.getByRole("navigation", {
      name: "Schedule generator steps",
    });
    for (const title of [
      "Configuration",
      "Setup Courses",
      "Review & Generate",
      "Schedule Summary",
    ]) {
      expect(stepper.textContent).toContain(title);
    }
    expect(screen.queryByText("Choose Year")).toBeNull();

    // Scope on top, then the Preferred Days. Course rules (Required Day,
    // Preferred Room) live in Step 2's Configure panel.
    expect(screen.getByLabelText("Year level")).toBeTruthy();
    expect(screen.queryByText("Preferred Meetings")).toBeNull();
    expect(screen.queryByText("Forced Day")).toBeNull();
    expect(screen.queryByText("Field Courses")).toBeNull();
    // The step area scrolls: the modal sizes itself to its content, so when
    // the content is taller than the viewport this is what gives.
    expect(container.querySelector("main")?.className).toContain(
      "overflow-y-auto",
    );

    const continueButton = screen.getByRole("button", { name: /^Continue/ });
    await waitFor(() =>
      expect((continueButton as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(continueButton);

    // Step 2 is one row per course, with redesigned class configuration columns.
    await waitFor(() =>
      expect(screen.getByRole("columnheader", { name: "Course" })).toBeTruthy(),
    );
    for (const heading of [
      "Regular",
      "Split",
      "Integrated",
      "Delivery Mode",
      "Duration",
      "Configure",
    ]) {
      expect(screen.getByRole("columnheader", { name: new RegExp(`${heading}$`) })).toBeTruthy();
    }
    expect(screen.getByRole("button", { name: /Configure/ })).toBeTruthy();

    const delivery = screen.getByRole<HTMLSelectElement>("combobox", { name: "Delivery mode for IT 101" });
    await waitFor(() => expect(delivery.disabled).toBe(false));
    fireEvent.change(delivery, { target: { value: "online" } });
    fireEvent.click(screen.getByRole("button", { name: /^Continue/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Back/ }));
    const restoredDelivery = await screen.findByRole<HTMLSelectElement>("combobox", { name: "Delivery mode for IT 101" });
    expect(restoredDelivery.value).toBe("online");

    fireEvent.click(
      screen.getByRole("button", { name: "Close schedule generator" }),
    );
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("limits every section to the days left after exclusions on step 1", async () => {
    post.mockImplementation((url: string) => {
      if (url === "/schedule-recommendations/year-level-preview/queue") {
        return Promise.resolve({ data: { run_id: "run-days" } });
      }
      return Promise.reject(new Error(`Unexpected POST ${url}`));
    });

    renderWorkflow(
      <YearLevelGenerateScheduleWorkflow
        onClose={vi.fn()}
        sections={sections}
        courses={courses}
        activeSemester={activeSemester}
        departmentId={2}
        existingSchedules={[]}
        onAccepted={vi.fn()}
      />,
    );

    const days = await screen.findByRole("group", { name: "Preferred days" });
    // Every day starts in; exclude the rest out of order. Clicking an
    // excluded day restores it.
    for (const day of ["Saturday", "Thursday", "Monday", "Sunday", "Friday", "Monday"]) {
      fireEvent.click(within(days).getByRole("button", { name: day }));
    }
    await waitFor(() =>
      expect(
        within(screen.getByRole("group", { name: "Preferred days" }))
          .getByRole("button", { name: "Thursday" })
          .getAttribute("aria-pressed"),
      ).toBe("true"),
    );
    expect(
      within(screen.getByRole("group", { name: "Preferred days" }))
        .getByRole("button", { name: "Monday" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
    // Friday and Saturday are excluded, so they cannot be paired.
    const pairSwitch = screen.getByRole("switch", {
      name: "Allow Friday and Saturday as Paired Days",
    }) as HTMLButtonElement;
    expect(pairSwitch.disabled).toBe(true);
    expect(
      screen.getByText("Restore Friday and Saturday to pair Friday with Saturday."),
    ).toBeTruthy();

    for (let step = 1; step <= 2; step += 1) {
      const continueButton = screen.getByRole("button", { name: /^Continue/ });
      await waitFor(() =>
        expect((continueButton as HTMLButtonElement).disabled).toBe(false),
      );
      fireEvent.click(continueButton);
    }

    expect(
      await screen.findByText(
        /limited to the Preferred Days \(Monday, Tuesday, Wednesday\)/,
      ),
    ).toBeTruthy();

    await clickGenerate();

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/schedule-recommendations/year-level-preview/queue",
        expect.objectContaining({
          section_configs: [
            expect.objectContaining({
              section_id: 10,
              allowed_days: ["Monday", "Tuesday", "Wednesday"],
            }),
          ],
        }),
      ),
    );
  });

  it("slides forward on Continue and back on Back", async () => {
    const { container } = renderWorkflow(
      <YearLevelGenerateScheduleWorkflow
        onClose={vi.fn()}
        sections={sections}
        courses={courses}
        activeSemester={activeSemester}
        departmentId={2}
        existingSchedules={[]}
        onAccepted={vi.fn()}
      />,
    );

    const continueButton = screen.getByRole("button", { name: /^Continue/ });
    await waitFor(() =>
      expect((continueButton as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(continueButton);

    await waitFor(() =>
      expect(
        container.querySelector('[class*="animate-stepInRight"]'),
      ).toBeTruthy(),
    );

    fireEvent.click(screen.getByRole("button", { name: /^Back/ }));

    await waitFor(() =>
      expect(
        container.querySelector('[class*="animate-stepInLeft"]'),
      ).toBeTruthy(),
    );
  });

  it("sends no day limit when no Preferred Days are picked", async () => {
    post.mockImplementation((url: string) => {
      if (url === "/schedule-recommendations/year-level-preview/queue") {
        return Promise.resolve({ data: { run_id: "run-4" } });
      }
      return Promise.reject(new Error(`Unexpected POST ${url}`));
    });

    renderWorkflow(
      <YearLevelGenerateScheduleWorkflow
        onClose={vi.fn()}
        sections={sections}
        courses={courses}
        activeSemester={activeSemester}
        departmentId={2}
        existingSchedules={[]}
        onAccepted={vi.fn()}
      />,
    );

    for (let step = 1; step <= 2; step += 1) {
      const continueButton = screen.getByRole("button", { name: /^Continue/ });
      await waitFor(() =>
        expect((continueButton as HTMLButtonElement).disabled).toBe(false),
      );
      fireEvent.click(continueButton);
    }

    await clickGenerate();

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/schedule-recommendations/year-level-preview/queue",
        expect.objectContaining({
          section_configs: [expect.objectContaining({ allowed_days: null })],
        }),
      ),
    );
  });

  // Required Day is chosen per run in Configure and never saved, so a run
  // starts without the department's saved ones (here, two on Monday).
  it("starts Setup Courses without the department's saved Required Days", async () => {
    const secondCourse: Course = {
      ...courses[0],
      id: "21",
      code: "IT 102",
      name: "Computer Programming 1",
    };
    get.mockImplementation((url: string) => {
      if (url === "/scheduling-settings") {
        return Promise.resolve({
          data: {
            forced_day_courses: [
              { id: 20, code: "IT 101", name: "Introduction to Computing" },
              { id: 21, code: "IT 102", name: "Computer Programming 1" },
            ],
            forced_day_rules: [
              { course_id: 20, day: "Monday" },
              { course_id: 21, day: "Monday" },
            ],
            field_course_codes: [],
          },
        });
      }
      if (url === "/rooms") return Promise.resolve({ data: [] });
      const curriculumResponse = curriculumEndpoints(url);
      if (curriculumResponse) return curriculumResponse;
      return Promise.resolve({ data: {} });
    });

    renderWorkflow(
      <YearLevelGenerateScheduleWorkflow
        onClose={vi.fn()}
        sections={sections}
        courses={[...courses, secondCourse]}
        activeSemester={activeSemester}
        departmentId={2}
        existingSchedules={[]}
        onAccepted={vi.fn()}
      />,
    );

    const continueButton = screen.getByRole("button", { name: /^Continue/ });
    await waitFor(() =>
      expect((continueButton as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(continueButton);

    expect(await screen.findByText("IT 101")).toBeTruthy();
    expect(screen.queryByText(/Same-day concentration warning/)).toBeNull();
    expect(screen.queryByText(/MONDAY/i)).toBeNull();
  });

  it("sends Integrated component days from Configure with the run, and saves against the run's own context", async () => {
    const integratedCourse: Course = {
      ...courses[0],
      code: "IT 103",
      name: "Integrated App Software",
      lectureHours: 2,
      labHours: 1,
      roomTypeRequired: "laboratory",
    };
    const row = (meetingType: "lecture" | "laboratory", day: string, start: string, end: string) => ({
      id: meetingType === "lecture" ? 601 : 602,
      semester_id: 1,
      department_id: 2,
      course_id: 20,
      section_id: 10,
      room_id: null,
      day,
      start_time: start,
      end_time: end,
      mode: "on-site" as const,
      status: "draft" as const,
      meeting_type: meetingType,
      split_group_id: "g-20",
    });
    const generated = [row("lecture", "Monday", "08:00:00", "10:00:00"), row("laboratory", "Thursday", "08:00:00", "09:00:00")];
    const pins = { lecture: "Monday", laboratory: "Thursday" };
    get.mockImplementation((url: string) => {
      if (url === "/scheduling-settings") {
        return Promise.resolve({ data: { forced_day_rules: [], field_course_codes: [] } });
      }
      if (url === "/rooms") return Promise.resolve({ data: [] });
      if (url === "/courses") {
        return Promise.resolve({
          data: [{
            id: 20, course_code: "IT 103", course_name: "Integrated App Software", units: 3,
            lecture_hours: 2, lab_hours: 1, course_category: "major", semester: "1st",
            department_id: 2, year_level: "1", room_type_required: "laboratory", status: "active",
          }],
        });
      }
      const curriculumResponse = curriculumEndpoints(url);
      if (curriculumResponse) return curriculumResponse;
      if (url === "/schedule-recommendations/generation-runs/run-9") {
        return Promise.resolve({
          data: {
            status: "completed",
            // The server echoes the normalized days the run used.
            result: { schedules: generated, component_required_days: { "10": { "20": pins } } },
          },
        });
      }
      return Promise.resolve({ data: {} });
    });
    post.mockImplementation((url: string) => {
      if (url === "/schedule-recommendations/year-level-preview/queue") {
        return Promise.resolve({ data: { run_id: "run-9" } });
      }
      if (url === "/schedules/batch") return Promise.resolve({ data: { schedules: generated } });
      return Promise.reject(new Error(`Unexpected POST ${url}`));
    });

    renderWorkflow(
      <YearLevelGenerateScheduleWorkflow
        onClose={vi.fn()}
        sections={sections}
        courses={[integratedCourse]}
        activeSemester={activeSemester}
        departmentId={2}
        existingSchedules={[]}
        onAccepted={vi.fn()}
      />,
    );

    const continueToSetup = screen.getByRole("button", { name: /^Continue/ });
    await waitFor(() => expect((continueToSetup as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(continueToSetup);

    fireEvent.click(await screen.findByRole("checkbox", { name: "Integrated for IT 103" }));
    const delivery = screen.getByRole("combobox", { name: "Delivery mode for IT 103" });
    fireEvent.change(delivery, { target: { value: "hybrid" } });
    fireEvent.change(delivery, { target: { value: "onsite" } });
    fireEvent.click(screen.getByRole("button", { name: /^Configure$/ }));
    fireEvent.change(screen.getByLabelText("Lecture Required Day"), { target: { value: "Monday" } });
    fireEvent.change(screen.getByLabelText("Laboratory Required Day"), { target: { value: "Thursday" } });
    fireEvent.click(screen.getByRole("button", { name: /Apply Configuration/i }));
    expect(await screen.findByText("Lecture: Monday · Laboratory: Thursday")).toBeDefined();

    const continueToReview = screen.getByRole("button", { name: /^Continue/ });
    await waitFor(() => expect((continueToReview as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(continueToReview);
    // The review summary shows the same effective values.
    expect(await screen.findByText("Lecture: Monday · Laboratory: Thursday")).toBeDefined();
    await clickGenerate();
    await screen.findByText(/class meetings generated/);
    expect(post).toHaveBeenCalledWith(
      "/schedule-recommendations/year-level-preview/queue",
      expect.objectContaining({
        section_configs: [
          expect.objectContaining({
            selected_split_session_course_ids: [20],
            delivery_modes_by_course_id: { 20: "on-site" },
            component_required_days_by_course_id: { 20: pins },
          }),
        ],
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Save & View Timetable" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/schedules/batch",
        expect.objectContaining({
          preserve_existing: true,
          section_configs: [{ section_id: 10, component_required_days_by_course_id: { 20: pins } }],
        }),
      ),
    );
  });
});

describe("YearLevelGenerateScheduleWorkflow auto-save", () => {
  const serverDraftUrl = "/schedule-generation-draft";
  const currentStep = () =>
    screen.getByRole("navigation", { name: "Schedule generator steps" }).querySelector('[aria-current="step"]')?.textContent ?? "";
  const workflow = () => (
    <YearLevelGenerateScheduleWorkflow
      onClose={vi.fn()}
      sections={sections}
      courses={courses}
      activeSemester={activeSemester}
      departmentId={2}
      existingSchedules={[]}
      onAccepted={vi.fn()}
    />
  );
  const answer = (draft: unknown) => (url: string) => {
    if (url === serverDraftUrl) return Promise.resolve({ data: draft });
    if (url === "/scheduling-settings") return Promise.resolve({ data: { forced_day_rules: [], field_course_codes: [] } });
    if (url === "/rooms") return Promise.resolve({ data: [] });
    if (url.startsWith("/schedule-recommendations/generation-runs/")) {
      return Promise.resolve({ data: {
        run_id: "run-42", status: "completed", year_level: 1, created_at: "2026-11-15T00:00:00Z",
        result: { status: "completed", schedules: [{ id: 1, section_id: 10, course_id: 20, day: "Monday", start_time: "07:00", end_time: "08:30", mode: "on-site" }] },
      } });
    }
    if (url === "/schedule-recommendations/active-generation-run") return Promise.resolve({ data: { run: null } });
    return curriculumEndpoints(url) ?? Promise.resolve({ data: {} });
  };

  beforeEach(() => {
    localStorage.clear();
    clearDataCache();
    get.mockReset();
    post.mockReset();
  });

  it("resumes newer progress saved on another device without generating again", async () => {
    get.mockImplementation(answer({
      revision: 50,
      payload: {
        step: 2, year_level: 1, active_section_id: "10", target_section_ids: null, configs: {},
        setup_draft: { completed: true, preferredDays: ["Monday"], excludedCourseIds: [] },
        course_defaults: null, run_id: null, saved_at: Date.now(),
      },
    }));

    renderWorkflow(workflow());

    await waitFor(() => expect(currentStep()).toContain("Setup Courses"), { timeout: 5000 });
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps this browser's newer copy over an older server copy", async () => {
    localStorage.setItem("wicars.year-level-wizard.v5.2.1", JSON.stringify({
      step: 2, yearLevel: 1, activeSectionId: "10", configs: {},
      setupDraft: { completed: true, preferredDays: ["Monday"] }, savedAt: Date.now(),
    }));
    get.mockImplementation(answer({
      revision: 5,
      payload: {
        step: 1, year_level: 1, active_section_id: null, target_section_ids: null, configs: {},
        setup_draft: { completed: false, preferredDays: [], excludedCourseIds: [] },
        course_defaults: null, run_id: null, saved_at: 1,
      },
    }));

    renderWorkflow(workflow());

    expect(currentStep()).toContain("Setup Courses");
    await waitFor(() => expect(get).toHaveBeenCalledWith(serverDraftUrl, expect.anything()), { timeout: 5000 });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(currentStep()).toContain("Setup Courses");
  });

  it("re-attaches the saved generation run by reading it, never by queueing a new one", async () => {
    get.mockImplementation(answer({
      revision: 60,
      payload: {
        step: 4, year_level: 1, active_section_id: "10", target_section_ids: null, configs: {},
        setup_draft: { completed: true, preferredDays: ["Monday"], excludedCourseIds: [] },
        course_defaults: null, run_id: "run-42", saved_at: Date.now(),
      },
    }));

    renderWorkflow(workflow());

    await waitFor(
      () => expect(get).toHaveBeenCalledWith("/schedule-recommendations/generation-runs/run-42"),
      { timeout: 5000 },
    );
    await waitFor(() => expect(currentStep()).toContain("Schedule Summary"), { timeout: 5000 });
    expect(post).not.toHaveBeenCalled();
  });
});
