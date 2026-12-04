# Schedule History: Reuse Schedule and Export JSON

## Comprehensive review · 2026-12-03

An authorized schedule builder can reuse a VPAA-approved timetable in a separate active academic period with the same semester term. For example, a first-semester timetable from A.Y. 2025–2026 can seed first semester in A.Y. 2026–2027. Activate the destination period, prepare the matching sections, and select **Reuse schedule** from the approval or semester snapshot. The result is a new draft in Schedule Builder. Schedule History retains the source approval and its snapshots.

The clearing instruction came from the reuse issue dialog. The dialog showed the same draft-reset instruction for every duplicate, regardless of the destination class's status. The backend already created new rows and scoped conflicts to the active semester. Preventing a duplicate or overwrite in the destination remains necessary. Semester activation and reuse require no deletion of the approved source.

### Findings and fixes

| Priority | Finding and root cause | Components and implementation |
|---|---|---|
| High | Reuse could add draft meetings to a section claimed by a pending or approved submission when the proposed course and times differed. The planner checked duplicates and overlaps but skipped the submission lock applied by manual creation. | `ScheduleReuseService`, `ScheduleSubmission`, and `ScheduleController` share the included-submission rule. Reuse also rejects protected timetable row statuses, including legacy rows without a submission record. The same guards apply to preview and save. |
| High | A reuse request could target the source academic period if the original rows were absent. The service compared semester labels but allowed the same period ID and directly reused the source section ID. | `ScheduleReuseService` rejects the source period as a destination and maps the saved section to the destination period. It refuses inconsistent period references, missing section IDs, ambiguous mappings, and destination sections without a program. The History confirmation names the destination and the server rechecks it under the academic-period lock. |
| Medium | The duplicate query checked the Cartesian product of destination section IDs and course IDs. An existing course in section B could block reuse of that course into section A even when the snapshot proposed a different course for section B. | `ScheduleReuseService` checks exact section/course pairs. Existing classes in editable sections can coexist with the proposed draft when the remaining scheduling rules pass. |
| Medium | The reuse validator passed one meeting at a time to the duration rule. A Consecutive Days run could pass per-meeting checks while exceeding its combined duration allowance. | `ScheduleReuseService` passes the other proposed meetings for the same section and course to the existing rule engine. It memoizes delegation checks per program and course within the plan. |
| Medium | Users saw a reset instruction for destination classes at every workflow stage. Semester snapshots were reachable through the API but the page always requested VPAA approvals. | `ScheduleReuseIssuesModal` names the destination conflict, uses separate guidance for locked sections, and directs users to review the affected classes. `ScheduleHistory` adds an event filter with **VPAA approvals** as the default, a distinct **Semester snapshot** label, and the academic year in the compact table. |
| Medium | Approval versions relied on the linked semester for period labels. Reuse lineage was available in the creation audit, but absent from later historical approvals and exports. | `ScheduleHistoryRecorder` stamps the period. New approvals and semester snapshots record the source history IDs for reused meetings that still have their copied row IDs. The list, preview, and JSON export show the recorded origin. |
| Low | A filter change could temporarily leave the old page's actions visible, and the detail adapter treated every meeting as finalized. A missing timestamp or snapshot could also break display. | `ScheduleHistory` scopes cached pages to the account, filter, and page. Reuse requires current list permissions. The preview uses saved approved-stage statuses, and the table and preview handle missing dates and missing meeting payloads. |
| Low | The planner resolved the same source sections more than once and searched the destination collection repeatedly. Read-only list requests also resolved write permissions. | Reuse indexes section mappings once, the history list skips write-permission queries for read-only roles, and class details continue to load only when requested. |

### Lifecycle and integrity

| Stage | Behavior reviewed |
|---|---|
| Draft and generated schedules | Working timetables live in the active Schedule Builder. A reused timetable begins at `draft` with new meeting IDs and split groups. Creation records source history and destination IDs in the audit. |
| Submitted and Dean-approved | Submission revisions and included section membership control review and editing. Dean approval advances its cohort to VPAA review. A separate historical approval appears after VPAA approval. |
| Returned, recalled, and resubmitted | Approval history and revision records retain those decisions. A partial recall keeps the remaining included sections claimed. Resubmission creates a new submission revision for the affected cohort. |
| VPAA-approved and finalized | VPAA approval captures the frozen signatories and timetable. The destination stages govern instructor assignment, reassignment, and finalization. Instructors and approvals from the source are excluded from the draft. |
| Semester snapshot | Activation records the outgoing approved rows and preserves both terms' workspaces. The initial approval and the later semester snapshot are separate events. The snapshot can contain subsequent instructor assignments or finalized statuses. |

### Boundaries and follow-up

- Reuse requires an active destination in a different academic year for the same semester term. Sections, curriculum, room availability and access, program ownership, course placement, and conflicts are checked against that destination. The complete request is atomic and retrying it cannot create duplicate section/course records.
- History uses the existing department viewing scope, with write access checked on source and destination programs. Mixed-program entries remain all-or-nothing. A future scoped reuse action would need explicit section selection and the same server-side ownership and compatibility checks.
- The History page reports room incompatibilities. The API supports reviewed room replacements through preview and reuse, and the page has no replacement picker. A future picker can build on those endpoints.
- Origin labels are captured in newly written approvals and semester snapshots from existing audit evidence. Older snapshots retain their recorded data. A regenerated meeting with a fresh ID has its own creation history.
- Large copies still run the shared overlap and batch-validation pipeline while the write is protected. Production latency and database lock contention need measurement before changing that pipeline.

### Verification

- Focused Schedule History reuse suite passed with 32 tests and 275 assertions. It covered retained source rows, editing the copy, Dean and VPAA approval, semester snapshot lineage, program ownership, destination claims, duplicates, room conflicts, stale destinations, and linked meeting duration.
- The broader backend regression run passed with 280 tests and 2,921 assertions across history, signatories, approval and recall, activation, reset, year-level generation, and consecutive-day scheduling.
- Frontend regression coverage passed with 103 tests across Schedule History, schedule approvals, navigation access, and modal focus. TypeScript, the production build, scoped ESLint, and diff whitespace checks also passed.
- Scoped PHP Pint passed for the history and shared model changes. The existing formatting findings in `ScheduleController` also reproduce on the starting revision.
- Backend tests used an isolated SQLite database. Live data, MySQL/MariaDB lock contention, and rendered desktop and mobile layouts were outside verification.

## Prior review · 2026-11-10 to 2026-11-11

Date: 2026-11-10. Rechecked: 2026-11-11. Scope: Schedule History listing, Reuse Schedule, Export JSON (backend `backend/` + `wicars-ui/`).

## 1. How approved schedules are identified (as found)

| Concept | Where | Notes |
|---|---|---|
| Final approval | `DepartmentScheduleController::approveByVpaa` | Moves rows to `faculty_assignment`, sets the submission to `approved`, writes a `schedule_approved_by_vpaa` history version (source `department_workflow`) with the officials frozen in `signatories`. |
| VPAA-approved statuses | `ScheduleSemesterArchiver::VPAA_APPROVED_STATUSES` | `approved`, `faculty_assignment`, `reassignment`, `finalized`. |
| Semester snapshot | `SemesterController::activate` → `ScheduleSemesterArchiver` | On a semester switch, writes one `schedule_semester_archived` version (source `semester_change`) per department, holding only rows in a VPAA-approved status, plus instructor, split and label metadata. |
| Snapshot storage | `schedule_history_versions` / `schedule_history_items` | Each item keeps the full row in `after_snapshot` and display labels in `snapshot_metadata`. `original_schedule_id` is provenance only. |
| Shared validation | `RuleEngine`, `BatchConflictValidator` + `BatchConflictMessages`, `RuleEngine::validateConfiguredMeetingGroups`, `FacultyLoadService::projectLoad` | The same pipeline `POST /schedules/batch` uses. |

## 2. Issues found, by priority

1. **Fixed: Schedule History listed non-final events.** Dean approvals, Dean/VPAA returns and recalls were listed with approvals. The list now uses `ApprovedScheduleHistory` (VPAA approval + semester snapshot only). The `rejected` and `recalled` filters were removed, and the API answers `422` for them.
2. **Fixed: VPAA-approval snapshots lacked split metadata.** `ScheduleHistoryRecorder` stored `getAttributes()` only, so `split_group_id`, `meeting_type` and `meeting_index` (kept on `schedule_splits`) were lost. New versions include them. Older versions can read surviving split rows. When those rows have been permanently deleted, reuse reconstructs a legacy hybrid pair only from two recorded hybrid meetings for the same semester, section and course: one online and one on-site, with matching recorded lecture/laboratory hours and preferred pattern, and all three split fields absent. Courses with laboratory hours use an online lecture and on-site laboratory; lecture-only pairs use two lectures. The normal validation pipeline still checks the result. Incomplete or ambiguous legacy pairs return a `snapshot` issue; explicit null split fields in newer snapshots are not overwritten. Recovery changes only the proposed draft, never the saved history or exported JSON.
3. **By design: reuse never carries instructors.** Only the timetable (sections, courses, rooms, days, times, delivery modes) is reused; `faculty_id` is always null, and instructors are assigned again after VPAA approval, as in the normal workflow. The export still records the instructors of the approved schedule.
4. **Open (medium): approval versions do not stamp `academic_year` / `semester`.** Only the archiver writes these columns. Readers fall back to the `semesters` row; if that semester is soft-deleted, the term is unknown and reuse is refused. Fix: stamp both columns in `ScheduleHistoryRecorder::record`.
5. **Open (low): the same approved schedule can appear twice**, once as the VPAA approval and once as the semester snapshot. Both are legitimate records, so both stay listed with distinct labels.
6. **Open (low, pre-existing): `POST /schedules/batch` does not check the instructor unit ceiling** when a create operation carries `faculty_id`. Reuse is not affected because it never sets an instructor.
7. **Design constraint: sections are per-semester records.** Reuse matches each historical section to the active semester's section by department, program and name. Missing sections must be created first; reuse does not create sections.
8. **Fixed: reused drafts could be hidden by the frontend cache.** Successful reuse now invalidates schedule and dashboard data so returning to the Schedule Builder immediately loads the new drafts.
9. **Open (medium): mixed-program department snapshots have no partial reuse.** Every mapped section must be writable by the caller. A snapshot containing programs managed by different owners can therefore be refused even when part belongs to the caller. Supporting that case requires an ownership-scoped section/program selection; the existing ownership check must remain enforced.

## 3. What was built

### Endpoints

| Method | Path | Capability | Result |
|---|---|---|---|
| GET | `/api/schedule-history` | `schedule.view` | VPAA-approved entries only (`type=approved` or `type=archived`). |
| POST | `/api/schedule-history/{version}/reuse` | `schedule.create` (secretary, director, program head) | `201` with new draft schedule IDs, or `422`/`403` with `issues[]`. |
| GET | `/api/schedule-history/{version}/export` | `schedule.view` | `application/json` attachment, pretty-printed. |

Both actions return `404` for any entry that is not VPAA-approved or not visible to the user (other departments; the VPAA sees all). They are independent: export never creates schedules, and reuse never reads an exported file.

### Reuse checks (`ScheduleReuseService`)

| Check | Rule |
|---|---|
| Department | The entry's department must be the user's. Program heads may reuse only their program's sections. |
| Semester | The term (1st, 2nd or Summer) must match the active semester. The academic year may differ. |
| Sections | Each section must exist in the active semester (same program and name), be active, and have the same year level. |
| Curriculum | The active section must follow the same curriculum, and that curriculum must still be active. Course membership and placement come from `CurriculumPlacementRule`. |
| Facilities | The room must still exist and be available, the room type must fit, and borrowed rooms need a valid grant (`RuleEngine`). |
| Instructors | Not checked and not copied: reused classes have no instructor. |
| Saved schedule details | Legacy hybrid pairs with omitted split metadata must have enough recorded information to reconstruct both meetings safely. Incomplete or ambiguous legacy hybrid pairs require rebuilding the course or choosing a newer snapshot. |
| Conflicts | No room or section overlaps with the active semester (`RuleEngine`) or among the reused rows (`BatchConflictValidator`). The section must not already have the course this semester, and delegated-course duplicates are refused. |

Every failed check is returned as `{ check, message }`, and nothing is written. When all checks pass, inside the schedule write lock and one transaction, the service:

- creates new `schedules` rows with new keys and new split-group UUIDs, status `draft`, in the active semester and the mapped sections;
- records the change via `RevisionChangeRecorder`;
- writes a `schedule_created` audit entry with `source = schedule_history_reuse` and `reused_history_version_id`.

The history entry and the original rows are never modified. The new schedule follows the normal submit → Dean → VPAA workflow and does not inherit any approval.

A class that was temporarily online because of a room closure (`displaced_room_id`) is reused on-site in the room it was planned for. The room checks then decide whether that room is usable.

### JSON export (`ScheduleHistoryExporter`, schema `wicars.schedule-export` v1.0)

Top-level keys:

- `schema_version`, `exported_at`, `exported_by`
- `schedule`: history entry ID, event, original schedule IDs, counts
- `approval`: status, approver, approval time, submission ID, signatories
- `department`
- `academic_period`
- `curricula`
- `sections[].classes[]`: course, instructor, room (with building and type), day, times, `delivery_mode`, `is_hybrid`, `class_type`, split group
- `instructors[]`, `rooms[]`

Labels come from the recorded snapshot first; current records fill only the fields the snapshot did not keep.

## 4. Tests

- `backend/tests/Feature/ScheduleHistoryReuseTest.php`: successful reuse; different term refused, different academic year allowed; missing section; curriculum mismatch; unavailable room; reuse ignores the original instructor; conflicts with the active semester; no duplicate reuse; only VPAA-approved entries; department and role limits; export content and headers.
- `backend/tests/Feature/ScheduleHistoryTest.php`: listing limited to VPAA-approved entries.
- `wicars-ui/src/pages/vpaa/ScheduleHistory.test.tsx`: filters, export without reuse, confirmed reuse, issue list, cancelled reuse, Reuse hidden without `schedule.create`.

### 2026-11-11 follow-up verification

The local IT approval entry 736 contained 262 meetings across 18 sections, with no original schedule or split rows remaining. Before the fix, reuse returned 296 issues (232 meeting-detail issues and 64 facilities issues caused by missing component types). A read-only call through the corrected reuse planner reconstructed 116 hybrid pairs and validated all 262 meetings; the live schedule count stayed unchanged. Other sampled departments correctly reported existing-class duplicates or a different semester term. No live schedules were created, deleted or replaced during this check.

Regression coverage includes legacy lecture-only and lecture/laboratory hybrid reuse after original rows are permanently deleted, refusal of incomplete legacy pairs and explicit null metadata, preservation of recorded modern split links, and frontend schedule/dashboard cache invalidation.

Verification passed: 22 backend Schedule History/reuse tests (171 assertions), 10 frontend Schedule History tests, scoped PHP Pint and ESLint, and the frontend production build.

## 5. Readable reuse issue dialog (2026-11-11)

The narrow confirmation-style error dialog is replaced by a dedicated wide dialog using the existing shared `Modal`. Its desktop width can reach 1280px, with viewport limits, one scrolling content area, and visible header/footer controls. It shows the saved schedule name and period, a plain issue count, and confirmation that no classes were added.

Issues are grouped by category with counts. All groups are shown directly; the search bar, category filter buttons, Clear filters control, and redundant filtered-count line have been removed. Already scheduled courses are grouped under their sections, with one shared instruction: **Remove or reset the existing draft classes in Schedule Builder, then reuse this schedule.** Per-section **Full details** disclosures and repeated duplicate messages are omitted. Other errors, unknown check categories, and incomplete grouping fields remain readable. The footer Close button and header close control remain available.

Duplicate issues now include the optional fields `code: already_scheduled`, `section_name`, and `course_code`, alongside the existing `check` and `message`. Their concise message identifies the existing course and section. The UI also recognizes the older duplicate wording for compatibility. The shared instruction applies to draft classes; Reset eligibility and all scheduling/permission checks remain enforced. This dialog does not delete or reset classes.

Keyboard dismissal restores focus to the originating Reuse button, including when the async request and table rerender replace that button. Shared `Modal` callers retain automatic focus capture by default; this dialog supplies its original trigger explicitly.

Initial redesign verification passed: 16 backend reuse tests (147 assertions), 15 Schedule History frontend tests plus 4 shared Modal tests, scoped PHP Pint and ESLint, diff whitespace checks, and the frontend production build. Frontend checks covered 146 grouped issues across 18 sections, search/filter counts, original message disclosures, unknown categories, incomplete metadata, and keyboard dismissal/focus restoration.

The later copy refinement passed all 15 Schedule History tests and scoped ESLint. Structured and legacy duplicate errors show the shared instruction once, without Full details or repeated messages. The subsequent removal of search and filters also passed all 15 tests and scoped ESLint, including verification that all 146 course codes remain visible across 18 sections and only the two close controls remain.

Visual verification limit: automatic approval review blocked launching Chrome for screenshot checks with a generic `blocked by policy` response. Desktop/mobile rendering has not been visually verified.
