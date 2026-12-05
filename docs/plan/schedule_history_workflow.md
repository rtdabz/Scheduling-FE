# Schedule History Implementation Workflow

Program ownership update (2026-11-25): reuse authorizes every saved source program and actual mapped
destination using the existing backend program rule. Secretary/Director can reuse only unheaded
programs; mixed history containing a headed program is refused atomically. Lists/details expose a
fresh `can_reuse` flag, and the interface invalidates it and pending confirmations after assignment
changes. Viewing, printing, export, and existing scheduling compatibility checks are unchanged.
See the [CAS ownership review](../../../backend/docs/cas-program-ownership-fix-2026-11-25.md).

## Goal

Provide an immutable, versioned history of schedule contents so authorized users can see who changed a schedule, what changed, and what the schedule looked like at that point in time.

The existing `scheduling_audit_logs` table should remain the activity/audit trail. Schedule history should add exact schedule snapshots and link the related history version through audit-log metadata.

## Proposed Workflow

```mermaid
flowchart TD
    A[User opens Schedule Builder or Approval page] --> B[Load current schedules for department and semester]
    B --> C{Requested action}

    C -->|Create, edit, archive, batch replace| D[Validate authentication, role, and department scope]
    C -->|Submit, approve, return, withdraw, finalize| D
    C -->|View history| V1[Request schedule-history versions]

    D --> E{Authorized?}
    E -->|No| E1[Return 403 and create no history]
    E -->|Yes| F[Validate payload, workflow status, and scheduling rules]

    F --> G{Valid?}
    G -->|No| G1[Return 422 with validation or conflict details]
    G -->|Yes| H[Begin database transaction]

    H --> I[Lock affected schedule scope by semester and department]
    I --> J[Read current affected schedules as before-state]
    J --> K[Apply schedule or workflow change]
    K --> L[Read affected schedules as after-state]
    L --> M[Determine action type and changed fields]
    M --> N[Create one immutable schedule_history_version]
    N --> O[Store complete schedule snapshot items for the version]
    O --> P[Write existing scheduling_audit_logs event with history_version_id in metadata]
    P --> Q{All writes succeeded?}

    Q -->|No| R[Roll back schedule, history, and audit writes]
    Q -->|Yes| S[Commit transaction]
    S --> T[Invalidate affected API caches]
    T --> U[Send existing workflow notifications]
    U --> W[Return updated schedule and version reference]

    V1 --> V2[Authorize history access by role and department]
    V2 --> V3{Authorized?}
    V3 -->|No| E1
    V3 -->|Yes| V4[Filter versions by semester, department, section, action, actor, or date]
    V4 --> V5[Show newest-first version timeline]
    V5 --> V6[User selects a version]
    V6 --> V7[Load immutable snapshot and change summary]
    V7 --> V8{Compare with another version?}
    V8 -->|Yes| V9[Display added, modified, deleted, and status-changed entries]
    V8 -->|No| V10[Display schedule snapshot]
    V9 --> V11{Restore requested?}
    V10 --> V11
    V11 -->|No| V12[Remain in read-only history view]
    V11 -->|Yes| V13[Require authorized editable workflow stage]
    V13 --> V14[Copy selected snapshot into a proposed draft]
    V14 --> F
```

## Recommended Data Ownership

```mermaid
erDiagram
    USERS ||--o{ SCHEDULE_HISTORY_VERSIONS : creates
    SEMESTERS ||--o{ SCHEDULE_HISTORY_VERSIONS : groups
    DEPARTMENTS ||--o{ SCHEDULE_HISTORY_VERSIONS : owns
    SCHEDULE_HISTORY_VERSIONS ||--|{ SCHEDULE_HISTORY_ITEMS : contains
    SCHEDULE_HISTORY_VERSIONS ||--o{ SCHEDULING_AUDIT_LOGS : referenced_by

    SCHEDULE_HISTORY_VERSIONS {
        bigint id PK
        bigint semester_id FK
        bigint department_id FK
        bigint actor_user_id FK
        string action
        string source
        text reason
        json change_summary
        timestamp created_at
    }

    SCHEDULE_HISTORY_ITEMS {
        bigint id PK
        bigint history_version_id FK
        bigint original_schedule_id
        string day
        time start_time
        time end_time
        string mode
        boolean is_hybrid
        string preferred_pattern
        string split_group_id
        string meeting_type
        integer meeting_index
        string status
        text rejection_reason
        json snapshot_metadata
    }
```

`original_schedule_id` is provenance only and should not be a foreign key because the live schedule may later be deleted. Section, course, faculty, and room IDs remain inside the immutable schedule snapshot; display labels remain in `snapshot_metadata` so history does not depend on live relationships.

## Capture Rules

- Activating a different semester changes the active scheduling context in an atomic transaction. The system locks semester records in a consistent order, snapshots the outgoing VPAA-approved schedules (`approved`, `faculty_assignment`, `reassignment`, `finalized`) once per department, ends the outgoing context, and activates the selected context. Existing sections, schedules in every workflow status, submissions, and existing Schedule History versions and items remain unchanged for both periods; activation never resets a workspace or deletes its rows. Separate `semester_ended` and `semester_activated` audit events record the saved semester, academic year, actor, and actual transition time; the ended event also identifies the new snapshots. Repeating activation of the already-active semester creates no duplicate event or snapshot, and stale confirmations must be refreshed before proceeding. A snapshot failure rolls back the complete transition.
- The Schedule History page lists final VPAA approvals (`schedule_approved_by_vpaa`) and confirmed modifications (`schedule_modified_by_vpaa`) through `GET /schedule-history?type=approved`. See `reports/schedule_history_reuse_review.md` for Reuse Schedule and Export JSON.
- In **Schedule Approved**, the VPAA can open **Modify Schedule** for an approved submission in the active semester. The Master Calendar edits a separate draft and validates day, time, and classroom moves against existing rules. The confirmation requires a reason and revalidates the reviewed draft before updating the same approved meeting records. Schedule History records the actor, reason, and both versions. It labels printed snapshots with their history entry ID.
- The **Semester snapshots** filter lists `schedule_semester_archived` through `GET /schedule-history?type=archived`. These snapshots preserve schedule attributes, instructor assignments, split metadata, and recorded labels. For departments with several approval cohorts, each schedule retains its recorded submission signatories. Snapshot capture includes only schedules in a VPAA-approved status.
- New approvals save the academic year and semester term on the history version. New VPAA approvals and semester snapshots also record the source history IDs of any reused meeting rows they contain, using the draft creation audit as evidence.
- The history viewer's Print Schedule action mounts the Schedule Builder's existing print component with the immutable snapshot data, preserving the builder's formatting and A4 landscape PDF output.

- Capture history only after authorization and validation pass.
- Keep the live schedule change, history version, history items, and existing audit event in the same database transaction.
- Create one version per user action or API request, not one version per changed row.
- For batch saves, replacements, approval transitions, withdrawal, and finalization, snapshot the complete affected department-and-semester schedule so each version can be rendered independently.
- Store both a concise `change_summary` and the complete snapshot. The summary supports the timeline; the snapshot supports reliable comparison and recovery.
- Never update or delete history through ordinary application endpoints.
- Do not store passwords, tokens, request headers, or other secrets in history metadata.
- Notifications and cache invalidation should occur only after the transaction commits.

## Mixed Finalized And Revision Cohorts

- Recall is section-scoped. A selected section may move to `revision` while it is awaiting a Dean or VPAA decision in `submitted`, `approved_by_dean`, or `conditionally_approved`. Recall preserves the section's existing instructor assignments.
- Year-level schedule generation is eligible when the year level has no schedules, while all existing rows remain in the ordinary plotting statuses (`draft` or `completed`), or when every active section in that year level has been withdrawn and all of its schedule rows are in `revision`. Once any row enters `revision`, mixed plotting and revision rows are treated as a partial withdrawal and must not unlock generation. Submitted, approved, faculty-assignment, reassignment, and finalized sections remain blocked.
- Finalized and unselected approved sections retain their operational status and faculty assignments; their reviewer and approval data remain intact on the earlier `schedule_submissions` cycle. An authorized department schedule user may move a finalized section into the persisted `reassignment` status to change instructor assignments without changing the timetable placement. The section remains in `reassignment` across reloads and returns to `finalized` only after every schedule row has an instructor and finalization validation succeeds; the transition is ownership-scoped and recorded through the existing schedule history and audit log.
- VPAA approval closes department recall for sections in `approved`, `faculty_assignment`, `reassignment`, or `finalized`, regardless of instructor assignments or handoff completion.
- An authorized user can permanently delete a section from Sections at any approval stage in the active semester. The deletion removes that section's live classes and submission membership in one transaction. Remaining sections keep their current stage, and an empty pending review is cancelled. The submitted snapshot, recorded decisions, and deletion audit remain available as history. Legacy archived classes and meeting splits retain their existing protection.
- After revision, submission includes all sections currently in a ready status (`completed`, `rejected`, or `rejected_by_dean`) and excludes sections already protected by submission, approval, faculty-assignment, or finalized states.
- The initial department submission remains all-or-nothing. A partial cohort is allowed only when other sections already belong to a protected approval or finalized cohort.
- Dean and VPAA decisions update only rows at their respective pending stage, so an earlier finalized cohort never re-enters approval.
- Each resubmission creates a new `schedule_submissions` revision linked to its parent and attaches only the revised cohort through `schedule_submission_sections`.
- A bulk withdrawal may span sections whose current approval state belongs to different submission revisions. Resolve each selected section to its latest `included` submission membership and update every affected submission cycle in the same transaction; do not attach the entire action only to the newest matching revision.
- Dean and VPAA queues filter normalized submission status and section membership rather than reconstructing state from timetable rows or notifications.
- Workflow audit and history metadata must include `selected_section_ids` and link to `schedule_submission_id` for partial withdrawal and resubmission actions.
- Submission, recall, and the four Dean and VPAA review actions lock the academic periods before the department row. They recheck the active period and workflow scope before saving. A review names the submission or gives the active semester ID and exact reviewed section IDs for legacy meetings. The transition, reviewer fields, signatories, audit entry, and history snapshot commit together. Notifications and cache invalidation follow the commit.

- Schedule History reuse confirms the destination semester and sends its ID as `expected_active_semester_id`. The server checks it under the activation lock before creating a draft for that semester.
- The destination must be a separate active academic period in the same semester term. Reuse creates new draft meetings and split groups for matching sections, with instructor assignment and approval handled by the destination workflow. The saved source remains available in History.
- When a saved course belongs to a different program, reuse can follow a recorded course split into the destination program. Fix any remaining cross-program course placement in the destination curriculum. If the course has no recorded split into that program, rebuild the timetable in Schedule Builder using the corrected curriculum.
- Reuse rejects an existing section/course combination, a destination section that has protected timetable rows or included submission membership, and cases where two source sections map to the same destination. A withdrawn submission membership permits reuse only when the section and proposed meetings pass the remaining checks. The complete reuse request succeeds or rolls back together.
- A review is pinned to the submission ID it resolved before the lock, including requests that omit `schedule_submission_id`; a newer revision is never substituted. If that submission's included sections or their meeting stage changed while it waited, the action returns `409` with `error_code: submission_stage_changed` and changes nothing. A recall whose sections moved to another submission while it waited is refused the same way. A partially recalled submission stays reviewable for its remaining included sections only.
- A partially recalled submission keeps every section on its record. The approval queue shows it as `active/original Active · N Recalled`, the Schedule details dialog lists each recalled section with its current status (for example, resubmitted and pending review), and only the active sections are previewed and approved. A recall during Dean or VPAA review notifies them with the recalled section names and the number of sections still awaiting their approval.
- The approval page acts only on a queue loaded for the current request: a live event or refresh disables approval and return until the reload succeeds, and a confirmation is cancelled when its submission, stage, or section set changes.

## Suggested Actions

- `schedule_created`
- `schedule_updated`
- `schedule_archived`
- `schedule_batch_saved`
- `schedule_recommendation_applied`
- `schedule_submitted`
- `schedule_approved_by_dean`
- `schedule_returned_by_dean`
- `schedule_approved_by_vpaa`
- `schedule_returned_by_vpaa`
- `schedule_withdrawn`
- `instructor_assigned`
- `instructor_assignment_released`
- `schedule_finalized`
- `schedule_restored_as_draft`
- `schedule_restored`

These names should reuse the existing audit action names wherever they already exist.

## Restore Safety

History is read-only by default. A restore should never overwrite the live schedule directly. It should create a proposed draft or revision, then pass through the same department authorization, active-semester checks, workflow-stage restrictions, conflict validation, faculty-load validation, and approval process used by normal schedule changes.

## Suggested API Surface

```text
GET  /api/schedule-history
GET  /api/schedule-history/{version}
GET  /api/schedule-history/{version}/compare/{otherVersion}
POST /api/schedule-history/{version}/restore
```

The restore endpoint is optional for the first release. The minimum viable implementation is immutable capture, a paginated timeline, snapshot viewing, and version comparison.
