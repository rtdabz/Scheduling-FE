# VPAA Module Audit

Recorded 3 December 2026 from the frontend working tree at `b7edb7e` and backend working tree at `8931291`, including their local changes. The workflow evidence comes from synthetic accounts and an isolated SQLite database.

## Baseline corrections

- An explicit owning program is valid for a minor course. Reclassifying a major as a minor with no program supplied still defaults to the department catalog. Instructor eligibility for a minor is independent of its catalog program. The backend tests now check the API response, the stored owner, and eligibility for an instructor from a different program. [Course rules](../business_rules.md#curriculum-document-import) · [Backend tests](../../../../backend/tests/Feature/MajorInstructorRestrictionTest.php)
- The workflow guide keeps focus within the shared modal. The failing integration test reproduced a jsdom ordering difference when the selector combined candidate types with `:disabled`. The modal now collects candidates in document order and filters disabled controls separately. Chrome verified both Tab directions, focusing the field from **Go to control**, and returning focus to Help on Escape while the form stays open. All four combinations of desktop and narrow viewports with initially open and user-opened forms passed. [Shared dialog](../../../src/components/ui/Modal.tsx) · [Integration test](../../../src/onboarding/TaskGuideRunner.integration.test.tsx)

## Regression fixtures for later phases

Seed role defaults, a VPAA account without a department, and a department with a program, Dean, and Secretary. Use two academic years for First Semester, with AY 2026–2027 initially active and AY 2025–2026 retained. Use valid, nonoverlapping meetings for ordinary approval and historical-report checks. Run each failure case on a fresh fixture or database copy so an earlier decision cannot change the starting state.

| Case | Fixture and action | Audit result before remediation | Acceptance result |
| --- | --- | --- | --- |
| H1 · Stale review | Put two sections in one pending VPAA submission. Load the queue, recall one section as Secretary, then submit the original review as VPAA. | Approval returned `200` and moved the remaining section to `faculty_assignment`. | The decision returns `409`, and the reviewer must review the changed package. Repeat for return. |
| H2 · Approval preview | Seed more than 2,000 visible meetings dated later than the meeting in a pending submission. Load the approval queue and open the submission. | The submission was listed while its meeting was absent from the preview data. | The reviewer sees every meeting in the selected submission before deciding or printing. |
| H3 · Notification failure | Approve a valid submission while the notification store throws during delivery. Check the response and persisted section status. | The API returned `500` after recording VPAA approval. | The response reflects the committed decision. Notification delivery can be retried without rerunning approval. |
| H4 · Calendar and PDF | Seed 2,052 published meetings in one term. Compare the Master Calendar and PDF input, including a department filter. | The calendar received 1,000 meetings and the PDF received 2,000. | Calendar and PDF use the same complete dataset for the chosen semester and department. |
| H5 · Borrowed room | Place an approved borrowing department's class in the owner's room. Assign an instructor from the borrowing department. Compare both department reports and the published timetable. | The owner listed the room but omitted the booking. The timetable and borrower report included it. | The owner's room utilization preview and PDF both include the booking. |
| M1 · Dashboard progress | Publish a legacy section without a submission. Also approve the included section of a partially recalled submission. | The dashboard counted published legacy work as draft. The partial-recall fixture resolved to VPAA-approved in the API. | Dashboard progress agrees with the backend's resolved status for both cases. |
| M2 · Activity Log | Request the first 10 results with a small fixture, then repeat with 40,000 synthetic audit events. Compare rows, filters, totals, and CSV alongside timings. | The small fixture returned in 36 ms. The two larger local runs took about 8.9 seconds each. | First-page latency improves on the same local setup, with matching rows, filters, totals, and CSV. |
| M3–M4 · View freshness | Keep Schedule History and current-term Reports open while activating the retained term in another tab. Also exercise approval, assignment, and room changes with Reports open. | The calendar switched terms. Schedule History showed the new snapshot after manual refresh. Reports currently subscribes to settings and period changes. | History and current-term Reports refresh after relevant changes. An explicitly selected historical term stays selected. |
| M5 · Assignment access | Open the three assignment workspaces as the VPAA with no department. | Instructor Assignment opened a locked builder. The assignment list APIs returned `422`, and Cross-Department displayed an empty queue. | The links and APIs agree on the VPAA's role. The UI distinguishes errors from verified empty queues. |
| M6 · Historical export | Open a returned or recalled submission with a missing snapshot and a current working copy. | The export code can use the working copy. The details warning stays in the UI. | Export uses the recorded snapshot or identifies the working copy in the document itself. |
| L1 · Archived courses | Open Curriculums as VPAA and try to reach the course archive from the list. | The archive loaded by direct link. The list's Archived control showed archived curricula. | Archived Courses is accessible from the VPAA Curriculums page. |

## Verification

- Phase 0 backend rerun passed all 143 focused tests with two PHPUnit deprecation notices. The audit's full backend run had one failure in 2,336 tests, the superseded minor-program assertion covered by this rerun.
- Phase 0 frontend rerun passed all 79 onboarding and shared modal tests. ESLint passed for the two changed frontend files. The audit's full frontend run reported 2,009 passing tests, 13 failing tests, and one empty test suite. These full-suite counts are from before the Phase 0 corrections.
- A broader Phase 0 frontend run passed 509 of 515 tests. Four Gantt department-logo assertions and one teaching-load PDF color assertion failed. The narrow Master Calendar test also failed in the broader run when its `ResizeObserver` callback was unavailable, then all 22 Master Calendar tests passed in isolation. `TeamCarousel.test.tsx` is an empty tracked test file and is reported separately by Vitest. [Gantt tests](../../../src/components/GanttDepartmentLogos.test.tsx) · [PDF assertion](../../../src/pages/ClassSchedules/SchedulerPanel/teachingLoadSheet.test.ts) · [Calendar tests](../../../src/pages/vpaa/CalendarPage.test.tsx) · [Empty test file](../../../src/pages/landing/TeamCarousel.test.tsx)

## Phase 1 resolution

Approval and return decisions use a token tied to the full submission package. A recall or meeting change invalidates the token and requires a new review. The preview loads every meeting in the package, and the approval transaction queues decision notices for retryable delivery. [Phase 1 implementation and verification](../schedule_recall_approval_fix_plan.md#review-package-and-notification-delivery)

## Phase 2 resolution

| Priority | Finding | Resolution |
| --- | --- | --- |
| High | H4 · Master Calendar applied different meeting caps to the timeline and PDF. | The calendar reads all cursor pages for the active semester. The API applies department scope before paging. The PDF uses the same loaded meetings for the selected semester and department, including recorded signatories. Campus overlap indicators still account for meetings outside the selected department. |
| High | H5 · The owner's Room Utilization report filtered out approved bookings made by another department. | The report reads approved on-site bookings by physical room. The room owner sees every approved booking in its scoped rooms. The borrower sees its own approved bookings in external rooms. The directory, preview, and PDF use the booking data, and inventory totals reflect owned rooms. |
| Medium | M6 · A returned or recalled submission could export the current working copy as a historical document. | The historical PDF requires saved meetings for every section in scope. When the snapshot is missing or incomplete, the details table labels the available current working copy and the historical PDF is unavailable. |

Chrome verified 2,053 meetings across three pages, repeated the request with department scope, and generated a 127-page calendar PDF. The PDF contained the original meeting from the final API page and the expected synthetic bulk sections. The lender had no approved sections of its own, and its utilization preview and PDF both included the borrowing section. Chrome also verified the missing-snapshot message and labelled working copy. The large calendar rendered in about nine seconds on the local development server with SQLite.

All 162 focused backend tests and 148 focused frontend tests passed. TypeScript checking and the production frontend build passed.

## Phase 3 resolution

| Priority | Finding | Resolution |
| --- | --- | --- |
| Medium | M1 · Dashboard progress counted legacy approvals and approved sections in partially recalled packages as drafts. | Progress uses the backend's resolved status for each section in the active semester. A submission package supplies review timing and override details when available. |
| Medium | M2 · Activity Log normalized every matching Eloquent model before returning a page. | The list reads only the fields it needs in bounded batches, decodes recorded actor metadata once per row, and reuses the normalized timestamp for adjacent records with the same time. Pagination, filters, summaries, and CSV use the same normalized entries. |
| Medium | M3 · Schedule History stayed stale after approval or academic-period changes. | The final-approval list refreshes when it receives those changes or the tab regains focus. Older requests cannot replace newer results. The archived-history API serves semester snapshots. |
| Medium | M4 · Current-semester Reports missed approval, assignment, and room updates. | The directory and open current-semester preview reload after relevant changes. The preview pauses PDF generation until the refreshed data arrives. A semester change closes a preview of the former current term and preserves an explicit historical selection. |

Signed-in tabs for the same account share local workflow updates through the browser. With the websocket service disabled, Chrome verified that VPAA approval changed the open Room Utilization preview from two to three bookings and refreshed Schedule History in another tab. Activating a semester refreshed the approved-history list and Current semester Reports, while the explicit report selection stayed pinned. The archived-history API returned the snapshot created by the activation.

On the same local SQLite fixture with 40,000 synthetic scheduling events, the median first-page response over three runs fell from 2.54 seconds to 0.46 seconds. Successful list, later-page, filtered search, and CSV response bodies matched before and after. All 135 focused backend tests and 152 focused frontend tests passed. Scoped lint, TypeScript checking, and the production frontend build passed.

## Phase 4 resolution

| Priority | Finding | Resolution |
| --- | --- | --- |
| Medium | M5 · Assignment pages checked capabilities before determining whether the account had a department. A failed request could render as an empty queue. | Instructor Assignment, Cross-Department, and Course Assignment check for a department before redirecting or fetching workspace data. The API already requires the same context. A failed load offers Retry, and Cross-Department displays an empty queue after a successful empty response. VPAA emergency assignment access requires a department and the relevant capability. |
| Low | L1 · The course archive had a direct URL and legacy links, but no entry from Curriculums. | The VPAA's Curriculums page links to **Archived Courses**, and the archive links back. The curriculum status buttons filter curriculum records. |

Chrome verified all three deep links with a departmentless VPAA account. The pages stopped before fetching either list, and direct API requests returned the existing `422` department-context response. The VPAA opened the archived curriculum list and used the keyboard to reach a saved course in the separate archive. In a department session, an injected `503` displayed Retry. Retrying returned `200` and confirmed an empty incoming queue. The backend regressions also verified VPAA roster editing and course assignment with a valid emergency department scope.

All 198 focused backend tests and 109 focused frontend tests passed. TypeScript checking and the production frontend build passed. Scoped lint reported one existing TanStack Table compiler warning.

## Phase 5 release verification

Phase 5 verifies the fixes from Phases 0–4 and records the rollout requirements. It uses synthetic data in isolated SQLite and MariaDB databases. The browser ran against a production frontend build and the local Laravel API.

| Area | Result |
| --- | --- |
| VPAA navigation | Chrome loaded Dashboard, Users, Departments, Facilities, Designations, Instructors, Curriculums, Schedule Approval, Master Calendar, Reports, Activity Log, Schedule History, and Settings, plus the account and course archive destinations. The route sweep recorded no browser exceptions or failed API responses. |
| Approval and exports | Chrome reviewed a one-meeting submission, sent its review token, and received `200` on approval. Schedule History displayed **Approved by VPAA** and the published calendar included the meeting. The Calendar and Room Utilization preview links returned PDF documents. |
| Decision notifications | The approval persisted one job on the database queue. `php artisan queue:work database --once --queue=default` processed it and created one notice each for three eligible users, with zero pending or failed jobs in the fixture. |
| Concurrent workflow changes | The backend lock harness passed all 35 checks on a fresh MariaDB database. It covered recall and resubmission during review, competing decisions, duplicate submission, and stale recall. |

### Phase 5 finding

| Priority | Module | Issue and cause | Fix |
| --- | --- | --- | --- |
| Low | Curriculums · Archived Courses | The page heading and breadcrumb displayed **Details** because the shared page header treated the dedicated archive route as a generic curriculum detail. | Give the configured archive route the **Archived Courses** heading and breadcrumb. |

The final production build passed the browser check for the heading and breadcrumb. All 26 focused header, curriculum list, and archive tests passed. TypeScript checked the application and Vite configuration, and lint passed for the changed header files.

### Suite results and remaining findings

- All 2,351 backend tests passed on SQLite with 20,193 assertions. All 43 approval targeting, Reports, and Activity Log tests passed on MariaDB with 395 assertions. PHPUnit reported two deprecations in each run.
- The full frontend run reported 2,014 passes, 18 failures, and one empty test file. All 13 timeouts passed on narrower reruns, including the VPAA approval queue test and the isolated 59-course curriculum PDF preview. Five assertions and the empty test file still fail.

| Priority | Module | Remaining issue and likely cause | Recommended fix |
| --- | --- | --- | --- |
| Medium | Program Head dashboard and Instructor Timetable | Four Gantt tests fail. The Program Head fixture omits the program scope on the account and section. The instructor fixture omits the active-semester response that precedes the timetable and department requests. The tests currently provide incomplete regression coverage of schedule visibility and department logos. | Supply a matching program scope and active-semester response, then verify the expected published blocks and cross-department logos. [Gantt tests](../../../src/components/GanttDepartmentLogos.test.tsx) |
| Medium | Curriculum Import and shared workflow tests | The 59-course preview passed in isolation in about 10 seconds of test time and timed out at 20 seconds in both broader runs. The other 12 timeouts passed with fewer workers and a higher runner timeout. The pattern indicates test load sensitivity. | Profile the large preview test and reduce repeated render or query work. Keep a targeted preview check for the complete PDF fixture. [Curriculum Import test](../../../src/pages/curriculum/CurriculumImportPage.test.tsx) |
| Low | Teaching Load PDF | One assertion expects red deload values. The renderer explicitly sets them to black. The amounts and designation labels passed their assertions. | Confirm the approved PDF color rule, then align the renderer and assertion with it. [Teaching Load test](../../../src/pages/ClassSchedules/SchedulerPanel/teachingLoadSheet.test.ts) |
| Low | Landing page | Vitest discovers `TeamCarousel.test.tsx`, which has no test cases. | Add the intended test or remove the empty test file once its purpose is confirmed. [Empty test file](../../../src/pages/landing/TeamCarousel.test.tsx) |

### Rollout

1. Apply the schema migrations and verify the database queue uses the workflow database connection.
2. Release the matching frontend and backend together so named approval and return requests carry the review token required by the API. Start or restart the database queue worker on the released backend and verify it consumes the configured queue. [Approval and notification details](../schedule_recall_approval_fix_plan.md#review-package-and-notification-delivery)
3. In the target environment, verify a test submission appears in Schedule History and the published calendar after approval. Confirm the associated notice reaches its intended recipients and check the failed-job queue.
