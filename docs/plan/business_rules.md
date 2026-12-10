# Business Rules

## Gantt Chart publication

Published Gantt Charts show only schedules with final VPAA approval. The allowed
schedule statuses are `approved`, `faculty_assignment`, `reassignment`, and
`finalized`; the last three are operational stages after VPAA approval. Draft,
completed, submitted, Dean-approved, conditionally approved, returned/rejected,
unknown, and missing statuses are excluded. This applies to all role dashboards,
the master calendar, Dean schedule Gantt view, section timetables, instructor
assignment Gantt view, and instructor timetable dialogs.

The scheduler's **Room Schedule** dialog is the planning exception: it shows
all schedules already available in the scheduling workspace for the selected
room, including drafts, unsaved meetings, and schedules awaiting approval.
Its counts, time window, overlap warnings, and class details use those same
meetings so users can review the room timetable before approval. Existing room
and department filters still apply. Other Gantt views remain approved-only.

Facilities room schedules and the Dean Schedules table also show only these
VPAA-approved statuses, including room occupancy indicators, list/grid details,
counts, and prints. Draft or pending classes remain in the scheduling workspace
and approval queue. Cached page data uses a separate published-only key.

The Program Head's Schedules page, Section Timetables, and dashboard show classes
offered by their own program's sections, even when programs in the same college
share a room or course. Secretary and Director timetables cover their college.
Facilities, shared-room scheduling, and Cross-Department instructor assignment
continue to use their respective room and teaching scopes.

Published table and Facilities API reads use `view=published`; existing
Gantt-only reads use `view=gantt`. Both use the shared backend schedule visibility
policy applies the existing VPAA status allowlist before limits and pagination,
including initial-data selected-section and occupancy rows. Approval-queue
access cannot widen this view. Department, program, semester, room, and faculty
access rules continue to apply. General scheduling and approval reads retain
their existing visibility.

Frontend Gantt adapters retain status and reuse the shared approval predicate
from `lib/scheduleStatus.ts` through `filterVpaaApprovedSchedules`. Chart blocks,
counts, overlap indicators, time windows, weekly-meeting details, and exports
use approved meetings only, except in the Room Schedule planning dialog above.
Approval filtering does not remove draft meetings
from scheduling state or from scheduling conflict validation.

## Course additions after VPAA approval

A course attached to the active curriculum after final approval appears as
unscheduled in the section's Schedule Management workspace. If the section
has a recorded VPAA approval, an authorized scheduler can propose the new
course's meetings and send them to the Dean. A curriculum attachment that
would add a requirement to a section currently under review is blocked.

The Schedule Management toolbar hides the Request Course Addition button and
still shows when an existing request is under review. Each request covers one
course and all sections that still need it under the same assigned curriculum,
department, program, active academic period, and year level. Each section records
its meetings, academic requirements, and original approval.
The request appears as Course Addition in the existing Pending Approval queue
for the Dean, then the VPAA. Reviewers decide on the complete request and can
open the original VPAA approvals as read-only context.
The Schedule Approval navigation badge counts each pending Course Addition
for the reviewer whose approval is due.
Final approval revalidates occupancy and publishes the new meetings together.
The scheduler can
then assign their instructor and finalize staffing. The original approval,
instructor assignments, and meeting records retain their original values.
Schedule History shows the new approval and its link to the original approval.

The form recommends placements using Manual Plotting's time grid, durations,
occupancy, and placement rules. It accounts for existing meetings and other
meetings proposed in the same request. The scheduler selects one complete plan,
and the server rechecks it on submission and approval. If any affected section
lacks a valid placement or original approval, the form identifies that section
and prevents submission until the blocker is corrected.

Regular uses the course's required room type. Split distributes the weekly
minutes across two equal meetings and checks the permitted day pairs.
Integrated separates lecture and lab meetings. Field uses a field venue.
The meeting format determines which delivery modes are available, as in
Generate Schedule Step 2. Regular offers On-site and Online, Split offers
On-site, Hybrid, and Online, and Integrated offers On-site and Hybrid,
according to course eligibility. Hybrid Split pairs one on-site lecture
with one online lecture at the same time on separate days. Integrated
Hybrid keeps the lecture online and the laboratory in a physical lab.
Saved Consecutive Days rules use the existing run behavior, including
repeating the configured daily duration. Schedule Addition forms and review screens
display times in 12-hour format.

Academic edits to a course in an active VPAA-approved timetable require an
authorized change process. Ordinary timetable editing cannot change its days,
times, or rooms. The addition workflow applies to courses with no meeting in
the affected section. Authorized room recovery and instructor reassignment
follow their existing workflows.

## Instructor teaching load

Only the VPAA can edit instructor teaching loads. In Instructor Details, the
**Edit load** action sets the maximum and overload units. Deload units come
from the instructor's designations. Users with access to instructor records can
still view teaching loads and history. Availability editing follows the
existing instructor-assignment permissions.

The regular teaching limit is the instructor’s basic load plus permitted
overload. Assignments that reach the limit can be saved directly. Once an
instructor reaches the limit, further courses that add units are blocked.
While the load is below the limit, one final course can cross it by the portion
of its units that exceeds the remaining capacity. Saving that course requires
explicit confirmation and marks it as Pro-Bono. It blocks further assignments
while it remains assigned. For a batch that exceeds the limit, the load before
its last new course must be below the limit.

## Academic period in live views and reports

The Master Calendar, Sections, approval badge, and Department Management section
counts use the unique active semester. Published calendar and instructor exports
use the same semester for the displayed academic year and meeting rows. When
the active semester is unavailable, the live calendar and Sections show an
unavailable state and the live counts are zero.

Reports opens on **Current semester**, including when that period has no
approved classes. An explicit historical selection stays on the chosen semester.
Reports previews and exports use the selected semester for counts, meeting rows,
and shared-instructor program membership. The Reports API accepts
`semester_id=active` for live reads and a numeric semester ID for a saved period.
Calls that omit the semester filter retain their all-period reporting scope.
The Department Schedule preview, totals, and PDF use the approved sections in
the selected scope. Teaching Load includes eligible assignments across departments.

Archived semesters remain reportable by ID when their approved schedules are
retained. Schedule History is the source for schedules that survive only in
saved snapshots. Teaching History includes both retained assignments and
snapshot-only classes. A retained class supplies its current instructor, and
split meetings of one class count once. When earlier systems reused a semester
ID for another academic year, Teaching History keeps the recorded years separate.

The signed-in application verifies the active semester when it opens, receives
a Settings update, regains focus or visibility, or reconnects. A visible tab
also checks once a minute so it can recover from a missed update. A confirmed
change clears saved browser responses for the outgoing view and resets live
selections, forms and confirmations tied to it. Facility schedules and room
grants use the same numeric semester ID. Settings and profile forms retain
unrelated edits while their term-specific information reloads. Saved scheduling
drafts and explicitly selected historical records keep their original semester.

## Program Rooms access

Program Rooms requires more than one non-archived program in the department
office's own department. With one program, the Secretary or Director can still
use Rooms; Program Rooms is locked because allocation between programs is
unnecessary. Both the UI and API enforce this condition and re-evaluate access
when programs change. Program Head and Dean read-only room data remains available.
See [department module locking](department_module_locking_plan.md#program-rooms-access-2026-11-13).

## Parent archiving, room changes, and timetable restoration

Authoring must select non-archived parent records where the parent supports soft
deletion. Curriculum ownership may remain null for existing shared workflows.
Departments and programs cannot be archived while live operational dependencies
remain; archive responses name the blocking relations. Archived records alone
do not block parent archiving.

Room structural updates, including the separate department-assignment route,
validate the proposed room against affected timetable entries within the
scheduling lock and transaction. Incompatible room type, lecture-use policy, or
access changes require relocating classes first. Resolve program allocations
and pending or approved room requests in the active semester or in enabled upcoming
semesters before changing room ownership. Closed requests and requests in ended,
past, disabled, or archived periods belong to history. Archiving a room or a building is refused while its
rooms hold classes or such pending/approved room requests.

Room requests (department office to department office, where the office is the
department's Secretary or Director; lecture rooms only) are bound to one
explicit semester for listing, occupancy, and submission. New requests may target
the active period or an enabled upcoming period that has not ended. Live room request lists,
counts, recovery incidents, and transfer queues use the unique active period.
An empty active period shows zero records. Users can view saved records and decisions
for inactive periods in read-only history. Only the room's
current owner can approve: a request whose room was reassigned after submission
cannot be approved and must be cancelled and resubmitted. Returning or revoking
a grant requires the grant's semester to be active. Owner revocation automatically moves only the
borrower's classes in that room and semester that overlap the granted slot to
temporary Online delivery: `mode = online`, `room_id = null`, with the original
room and displacement time retained in `displaced_room_id` and `displaced_at`.
Those classes still need room reassignment; their day, time, instructor, and
schedule status remain unchanged. A borrower's Give Back/cancellation instead
moves the affected classes to Room TBA without changing their delivery mode.
Both actions record the change in schedule history (`room_grant_ended`), revision
tracking when applicable, the scheduling audit log, and a room-recovery case,
all in the grant transaction.
Notifications for request actions are delivered by a queued, retried job after
the action commits; a delivery failure never changes the action's response.
Closing a room changes its availability institution-wide. Only bookings in the active
period and enabled upcoming periods that have not ended are moved online for reassignment.
Past and archived timetables keep their recorded room assignments.
In **Reassign Room Schedule**, the **Laboratory** and **Lecture** checkboxes filter
the list and check matching eligible schedules, up to 30 total. Unchecking a type
removes its schedules from the selection. With both filters unchecked, the list
shows all room types.
**Find suitable rooms** searches at each class's scheduled day and time. It applies
validated replacements to eligible drafts automatically and shows the assigned
room in the schedule table. Each search checks the current room inventory, considers
recently added or updated department rooms first, and lists other suitable rooms
once, even when the batch proposes a different room. The search
excludes rooms already claimed for that time by pending transfers. Submitted classes
show a proposed room that takes effect when the department Dean approves it. Classes in **Reassignment**
can use this workflow for a room change at their original day and time, with their
assigned instructor and schedule stage retained. The **Transfer** action
refreshes the rooms assigned to the classes’ department. **Preview transfer** checks
the selected room using the current scheduling records.
Rooms the VPAA adds to the department appear in the active workspace through live
updates. If live updates are disconnected, opening the workspace fetches the
current list and the visible workspace checks for changes once a minute while idle.
The room picker disables any room whose type fails to match a selected class.
Choosing a room replaces the schedule list with that room's weekly timetable.
The timetable highlights the selected classes and then shows the proposed
placements still checked for transfer after preview.
It flags overlapping transfers, room bookings, and loans, and shows conflicts
reported by the preview.
Returning to the list preserves the selected classes.
Selecting a laboratory room displays its lab-only restriction before preview.
Refreshing the tab restores eligible class selections, the chosen destination, and
unexpired preview choices for the same account, semester, and recovery workspace.
Successful application or submission clears the saved draft.

Schedule restoration validates current scheduling rules and overlap conflicts
under the semester lock. Required linked meeting groups restore as a unit;
failure rolls back restored rows and audit records. Restoring split metadata
alone also requires an editable parent schedule and valid resulting meetings.

## Structural scheduling integrity

Section structural edits validate the complete resulting identity, including
retained fields. Existing classes must remain compatible with the department,
program, semester, curriculum, and curriculum course placement. Incompatible
changes require clearing the affected classes first; name changes and valid
unscheduled structural edits remain supported.

Replacing a curriculum course or moving its year/semester placement uses the
same scheduled-cohort dependency guard as direct removal. Batch attachment
checks every changed placement before writing; unchanged placements are allowed.

Split metadata is part of the timetable. Split writes require writable, live
parents in a plotting-editable stage, including the original parent when moving
a split. They use the scheduling scope lock, transactional rule/group validation,
history and revision recording, audit entries, and payload cache invalidation.
Required linked-meeting metadata cannot be removed independently.

Schedule creation, editing, deletion, and split changes target the active
semester. Schedule Management sends the semester it displays. The server checks
it under the same term lock as activation. Batch saves reread affected meetings
under lock, and submission uses the same term boundary when locking a timetable
for review.

Review & Generate checks selected courses per section using the active academic
year, semester, curriculum, and year level. **View already plotted courses**
opens a dialog that lists plotted courses by section. A section can have both
plotted and eligible courses. Approval locks apply to their own sections.
Review and queue status use confirmed eligibility for generation totals.
Schedule Summary counts and lists only sections with newly generated meetings
in its section filter.

Saving adds only newly generated draft meetings. Existing meetings and instructor
assignments are preserved and continue to participate in conflict checks. A partial
save leaves unplaced courses available for later scheduling. If another user plots
a course before the save, the server rejects the stale draft and the wizard returns
to Review & Generate. Reset remains a separate workflow.

## Batch section creation

**Add Sections** accepts a count for each selected year level in one program and active semester. Names use the same program name and each year’s number and letter sequence. For example, with `BSBA 2A` already in use, the next second-year section is `BSBA 2B`. The form previews each year and saves up to 50 sections in one transaction.

## Bulk section curriculum assignment

Bulk curriculum assignment follows the ordinary section structural-edit lock:
a section with locked schedules cannot change curriculum. The operation checks
fresh section records and existing schedule rows inside a transaction before
writing any assignment; one blocked change rejects the entire batch. Assigning
the section's current curriculum is a no-op and remains allowed. Department,
program, semester, year-level, and explicit section selection still determine
which sections are targeted.

## Section curriculum in manual scheduling

Each section records the curriculum it follows, so two sections of one year
level may follow different curricula in the same semester. The manual
scheduler's Curriculum control changes only the selected section, through the
ordinary section update (`PUT /api/sections/{id}`), and therefore keeps every
structural-edit guard above: locked classes block the change, and draft classes
from another curriculum or placement must be cleared first. Nothing is cleared
automatically.

Course options, year level, semester, and recorded class minutes come from the
section's own curriculum (`curriculum_placements` and
`class_minutes_by_curriculum` in `/api/initial-data`). When a section resolves
to a curriculum, the rule engine rejects a class whose course that curriculum
does not place (`curriculum_course_membership`); catalogue year and semester
apply only to a section with no resolvable curriculum.

## Department modules wait for a program

A department without a registered program has Sections, Academic Scheduling,
Facilities, Curriculum, Courses, and Schedule History locked (sidebar, page, and program-bound
API writes); they unlock as soon as the department has a program and relock if
its last program is removed. Cross-Department stays open: a department with no
program can still assign instructors to courses delegated to it. Course
Assignment (handing courses to another college) needs a program **and** final
VPAA approval of every active section; Dean approval alone does not open it, and
a recall, return, or reset closes it again. Details and open decisions:
[department_module_locking_plan](department_module_locking_plan.md).

## Correcting returned schedules

Dean returns (`rejected_by_dean`) and VPAA returns (`rejected`) immediately allow
Generate Schedule, Manual Plotting, conflict correction, and Reset for the existing
schedule owner. The rejected submission, comments, and submitted snapshot remain
in history. Pending review, approved, and finalized schedules remain protected;
any protected meeting in the selected generation scope blocks regeneration.

Resubmit Schedule requires normal department plotting readiness and at least one
saved timetable correction across the returned sections being submitted. It does
not require every returned section to change: sections without corrections retain
their existing timetables and are included in the new submission. Rejections
record submission-wide feedback, without a structured list of correction targets.
The server compares persisted course, day, time, room, mode, and hybrid settings
with the submitted snapshot. Status-only edits, instructor changes, identical
regeneration, changes later reverted, and changes to unrelated draft or recalled
sections do not count as corrections to a return; clearing a section alone does
not make it ready. Revision metadata refreshes after writes and on reload.
Resubmission creates a new revision for Dean review followed by VPAA review for
both revised and retained sections. Generation may mix editable draft, completed,
returned, and recalled sections.

Submit Schedule and Resubmit Schedule remain disabled until every editable section
in the writable scope is fully plotted and the aggregate correction check passes.
View sections remains available to identify incomplete sections. Readiness counts
the required course identities, so unrelated plotted courses cannot fill a missing
requirement, and includes compact occupancy data when the timetable is truncated.
The server also rejects empty sections and missing active courses in each assigned
curriculum's year and semester; another section's protected approval does not
exempt an incomplete section. Protected sections keep their existing statuses.
The submission review distinguishes unchanged timetables being resubmitted from
protected sections outside the current revision. Fully plotted editable drafts do
not require a separate Mark Done step. A server rejection keeps the review open
and refreshes section readiness without changing workflow statuses.

Courses with active sections under review are protected from academic and
scheduling edits. Recall or return pending schedules before changing the course.
The Dean and VPAA approval steps also check course hours against the saved
submission when that snapshot contains the hours.

## Course teaching assignment

**Which college teaches a course.** A course is *owned* by the college whose
curriculum offers it (`courses.department_id`) and may be *taught* by another
through an assignment for a particular academic semester. The authoritative
assignment is `course_teaching_assignments`, unique by course and `semesters.id`;
`courses.teaching_department_id`, `teaching_program_id`, and
`teaching_source_program_id` project the active semester's assignment for existing
workspace queries and API responses. Only teaching delegation is a decision anyone records;
the first follows from the curriculum. With no override recorded, the owner
teaches its own course — `SchedulingPolicy::assignedTeachingDepartmentId()`
resolves that fallback, and the rule engine holds instructor assignment to active
instructors of whichever college the answer names.

**Each academic semester keeps its own delegations.** A new semester starts
unassigned, even when it has the same period label as a previous academic year.
Returning to a previously selected academic year and semester restores its saved
course and section-level assignments, including intentional removals. Selecting
the already active period leaves those assignments unchanged. Existing schedules,
instructors, section returns, and history remain intact. Retained schedules and
their course responses resolve teaching responsibility by the schedule's own
semester. Assignment writes without an active semester are refused; the client
includes its expected active semester so a stale save cannot silently move work
into another semester. A new semester's assignment sends a new notification even
when the target department is the same as before.

**Cross-college handoffs follow the source offering's VPAA approval.** Program
Heads can send a handoff after final approval of their program's timetable. Its
own offerings become available to the receiving college at that same approval
scope. A handoff for a returned section uses its offering program's approval.
Other offerings of a shared course and existing handoffs without a recorded
source program use the offering college's approval. The receiving worklist,
pending count and staffing actions apply the same rule. Saved handoffs whose
plotted offerings are still waiting for approval are announced without a
staffing link.

**Majors and minors can be delegated.** A major may go to another college as
a whole, to a named program in another college, or to an eligible sibling
program in its own college. A handoff within its own college requires a named
program. A named teaching program limits instructor eligibility to that
program. Department-only handoffs use the receiving college's instructor pool.
The Course Assignment API reports `delegable` for both categories and
`is_major` identifies courses that need the same-college program check.

**Anyone may record the decision; the list is not shared.** The colleges settle
between themselves who teaches what, so any secretary or program head may record
the override for any delegable course, whichever college owns it. The *listing*
is the opposite: strictly the acting department's own.

**The course list is the department's curriculum, never a global list.** A
department sees a course on this page if and only if its own active curriculum
places that course. Ownership does not put a course on the list, and neither does
teaching it for someone else. Three consequences:

- **Year level comes from `curriculum_course.year_level`, not `courses.year_level`.**
  The stored column is a default; the pivot is the authority. A shared minor sits
  in a different year for every college that offers it, so the stored level is the
  wrong answer for all but one of them. The page's 1st–4th Year tabs are built
  from the pivot.
- **No active curriculum means an empty list.** There is nothing to offer and
  nothing to place. Falling back to ownership was worse than saying so: a college
  that owns no minors of its own would be handed every shared GEC and GEE subject
  in the institution, because a shared minor has `department_id IS NULL`.
- **A course delegated *in* is reported separately.** It belongs to the owner's
  curriculum, so it cannot be placed on this department's year grid. It appears
  under `incoming_cross_department_courses` instead, which is where the college
  answerable for teaching it goes looking.

The same scope drives the Auto-Assign Instructor wizard — see
`InitialDataController` — and the two must agree. A course the wizard will not
offer a department is not a course that department should be delegating.

## Course-driven room requirements

Departments have no Scheduling Profile or specialized-room enable switch.
`SchedulingPolicy::isLaboratoryCourse` derives laboratory requirements from
`lab_hours > 0` or `room_type_required = laboratory`. The course's selected
meeting configuration determines which lecture/laboratory components are built.
Lab defaults in Setup Courses appear when an included, non-field course needs
laboratory scheduling; excluding that course hides the controls without erasing
saved defaults.

Room access still follows ownership, shared-room policy, program allocation,
and approved borrowing for the semester and time window. A lecture-only major
may use a laboratory only when the existing course eligibility checks pass and
the room permits lecture use (`allow_lecture_usage`). This fallback now applies
regardless of the department's former Standard/Specialized classification.
Ordinary minor lectures do not gain laboratory access from this removal.

Missing rooms are handled by resource feasibility and the existing fallback
policies. Year-level generation with no physical rooms can require a room or an
explicit Online selection. Laboratory Room TBA remains conditional on existing
policy; a missing lab never changes a lab requirement into an ordinary lecture.

## Course-driven Split Session and Hybrid delivery

Split Session is available from **Step 2 - Setup Courses** for any course
without laboratory units; a course with laboratory units (LAB > 0, including
laboratory-only courses) is never a Split Session
(`SchedulingPolicy::balancedSplitEligible()`). The user
selects the course and the affected sections there; the retired Minor, Major,
and Hybrid department switches do not gate the selection. Eligibility is
calculated from the selected course's units, lecture/laboratory hours, delivery
mode, and section configuration. Course codes and department identity are not
used as a hard-coded eligibility shortcut.

The two Hybrid shapes are distinct:

- **Hybrid Split** is a lecture-only course scheduled as two lecture meetings
  on different days at the same time, one Online and one Face-to-Face, each
  `SchedulingPolicy::HYBRID_SPLIT_MEETING_MINUTES` (1.5 hours) long. A course
  qualifies when those two meetings equal its weekly contact time
  (`units × 60`), which today means three units. The Face-to-Face meeting
  uses a lecture room, or a laboratory flagged for lecture use only when the
  course is a lecture-only major; it never falls back to Room TBA.
  Either meeting may be the face-to-face one. When rooms and times leave
  both orders equally good, the order alternates by section and course, so
  sections do not all meet face-to-face on their first day.
- **Integrated Hybrid** (Hybrid Laboratory) is a major with lecture and
  laboratory components, chosen explicitly, scheduled as two separate sessions on different
  days: an Online lecture and a Face-to-Face laboratory. Each length is the
  user's to set in the course's Configure panel. It starts at the course's
  own: one hour per lecture unit, and three hours per laboratory unit or the
  department's Custom Lab Duration when one is set. Each component must fit
  the operating-day ceiling on the half-hour grid. `ClassDurationRule` and
  the constraint kernel count each Integrated component separately; the
  lecture and laboratory are not capped by a combined unit-derived total.
  Their delivery is fixed. The two are never merged into one block, even when
  a meeting pattern is supplied.

Integrated is always lecture + laboratory as two sessions; the course's
delivery decides the lecture:

- **Integrated On-site** — both face-to-face: the lecture in a lecture room,
  the laboratory in a laboratory. Sent as an Integrated course
  (`selected_split_session_course_ids`) whose delivery mode is `on-site`
  (`SchedulingPolicy::isIntegratedOnSite`).
- **Integrated Hybrid** — the lecture online, the laboratory face-to-face, as
  above.
- **Regular** is one meeting of the course's units.

### Laboratory courses: Regular, laboratory rooms and Room TBA

There is no manual Class Component choice; the room requirement follows the
course's units.

- A **Regular** course keeps its full duration as one meeting (a 2 LEC + 3 LAB
  course is one 5-hour meeting). It is never converted into a Split Session or
  an Integrated class. A course with laboratory units, even with lecture units
  too, meets in a **laboratory room**.
- **Integrated** (separate lecture and laboratory sessions) is only an
  explicit choice, available to any non-field course with lecture and
  laboratory units (`SchedulingPolicy::hasLectureAndLaboratoryComponents()`).
  Its online-lecture Hybrid delivery remains Major-only.
- **Split Session** is not offered to a course with laboratory units
  (`SchedulingPolicy::balancedSplitEligible()`).
- Laboratory meetings use **laboratory rooms only**
  (`SchedulingPolicy::labRoomTypes()` is always `['laboratory']`). When no
  laboratory is free the meeting stays on-site as **Room TBA**; it never falls
  back to a lecture classroom or online. The department's legacy
  Classroom/Either `lab_room_type` value is still stored but no longer widens
  this. Regular delivery for a course with lecture and laboratory units is
  On-Site only. Manual placement lists Room TBA for a laboratory meeting only at
  times no laboratory room is free.

### Setup Courses: course selection

Step 2 has no Default Settings panel. Each course's shape comes from its units
and its own Configure panel; there are no browser-saved course defaults and no
"customized" marker.

- **Allow Friday and Saturday as Paired Days** (`allow_friday_saturday_split`,
  set with the Preferred Days in Configuration)
  lets a Split Session or Hybrid Split also meet Friday + Saturday as a
  third regular pair. It ranks with MW and TTh, not in the Saturday fallback
  tier. Two-day classes, with or without this setting, take the pair whose
  days the section has used least so far (ties rotate by section and course),
  so they spread across MW, TTh and Friday + Saturday instead of packing onto
  one pair. A pair that cannot place still falls through to the others.

Step 2 lists a course when at least one selected, editable section still needs
it. The page explains when approval locks prevent courses from being scheduled.
**Continue** is disabled when there are no eligible courses to configure.

Every listed course starts checked. An unchecked course is left out of the run's
`course_ids`, field courses included. The API reads an empty list as "all
courses", so the wizard will not continue or generate with every course
unchecked.

### Field courses

For a Regular laboratory class, selecting a Field room under Preferred Room
sets Field delivery in the applicable section configs for that generation. The
course retains its laboratory room requirement. Integrated classes use a
laboratory room or Room TBA for their laboratory component.

A course is a field course only when the department makes it one: its
record requires the field (`room_type_required = field`), or its code is on
the department's field list (`department_course_rules.is_field`). Its name never does:
NSTP, ROTC and CWTS used to be field by keyword, with no way to turn it off.

In Setup Courses the list follows the Preferred Room. Picking a field room
adds the course to the list; No preference or a classroom removes it, and the
course is then scheduled like any other minor. The list is department-wide,
so the change applies to every section and is saved at once, like Required
Day. A lecture-only minor, or a course already on the list, is offered field
rooms beside its classrooms.

Both shapes are selected per course in Step 2. The generator and rule engine
must receive the same per-course configuration and must preserve all existing
room, time, section, capacity, forced-day, persisted-schedule, and delivery-mode
constraints.

When a selected Split Session has no complete valid two-meeting placement after
room, time, persisted-schedule, delivery-mode, and capacity constraints are
applied, generation must not silently convert it into a single full-duration
meeting. The run returns a recommendation instead. The recommendation may
offer Hybrid Split when vacant 1.5-hour slots can be used, or Regular Meeting
with an explicit On-site or Online choice. Both remain suggestions and require
user action before the configuration changes.
Both meetings of a Split Session or Hybrid Split use the same start and end
time (`split_group_same_time`, a hard rule in the generator, the rule engine and
the kernel). Integrated On-site and Integrated Hybrid lecture/laboratory
groups retain their own component times and durations when represented as
linked or Hybrid component groups. An explicit balanced meeting-pattern marker
still invokes its existing same-time group rule; interpretation must preserve
that marker rather than override save validation. Relocating one meeting of a
Split Session or Hybrid Split pair moves its partner to the new time on
the partner's own day; if the partner cannot take that time, the move is refused.
The Minor/GEC split search must retain every valid same-time slot in the
configured split-day patterns. Candidate truncation must not make Online or a
single meeting appear necessary while a later physical slot remains valid.

Split-course search order is lexicographic:

1. An unconfigured Minor course searches every valid physical single-meeting
   placement before any Online candidate is opened.
2. A configured Minor course searches every valid physical Split Session
   placement. If none can complete the run, generation stops with a
   recommendation; it does not add a single-meeting candidate to the domain.
3. Online is opened only according to the selected delivery mode or an
   explicitly chosen Hybrid Split/Regular Meeting recommendation.

Room compatibility, section conflicts, persisted and tentative schedules,
capacity, forced-day settings, and delivery-mode constraints remain hard rules
inside every tier.

## Step 1 Preferred Days

**Step 1 - Configuration** may limit a year level's run to chosen days
(`allowed_days`, one choice sent on every section). None chosen, or all seven,
means any day. It is a hard limit, not a ranking preference: the generator
places no meeting on a day left out, for a regular class, a Split Session, a
Hybrid Split or an Integrated Hybrid, and no retry strategy widens it.

- A two-meeting class keeps the MW or TTh pair whenever the chosen days allow
  one. When they allow neither, its pairs come from the chosen days instead,
  spaced pairs before back-to-back ones, so any two Preferred Days can hold it.
- Both Hybrid shapes need two different days, so one Preferred Day blocks a
  Hybrid course in the pre-check (`preferred_days_too_few_for_hybrid`). The
  response recommends adding another Preferred Day; a Split Session does not
  fall back to a single meeting.
- A course whose Required Day is not one of the Preferred Days is refused
  before generation, and Step 1 flags it as soon as the days are picked.
- A course whose own day limits (field weekdays, Sunday online-only) leave it
  nothing among the chosen days fails with an error naming the course and the
  Preferred Days.

## Course Configure panel: duration, Required Day, Preferred Room

Each course's **Configure** panel in Step 2 - Setup Courses carries every
course-level generation choice. Step 1 keeps the section-level Preferred
Meetings board and the year level's Preferred Days.

- **Custom Time Duration** changes the weekly length of a single-meeting class
  or of an on-site Split Session (entered per meeting; both meetings stay
  equal). It is sent per section as `duration_minutes_by_course_id`, reaches
  the solver on the course's requirement, and is judged by the year-level
  pre-check at the same length. The server refuses a length the save would
  reject: a single meeting may not exceed the course's weekly ceiling
  (`class_duration`), and a Split Session may not exceed the course's units
  (`minor_split_duration`, which accepts a shorter split and never a longer
  one). Integrated Hybrid's lecture and laboratory are set separately and sent
  as `component_minutes_by_course_id`; each must fit the teaching day and
  together they may not exceed the weekly ceiling. Hybrid Split keeps its
  fixed 1.5 h + 1.5 h.
- **Required Day** (optional) applies to one generation run (sent as
  `rule_overrides.forced_day_rules`; it is not saved as a department setting).
  A course with a Required Day meets once, on that day; its Split or
  Integrated markers are not sent.
- **Lecture Required Day** and **Laboratory Required Day** (optional) replace
  the single Required Day for an Integrated course, On-site or Hybrid. Each
  pins one component; blank means automatic. The course stays Integrated with
  its two meetings, component hours, delivery modes and room needs. The two
  days must differ, must be Preferred Days, and Sunday needs Sunday classes.
  They follow Apply To, are sent per section as
  `component_required_days_by_course_id`, and reach the solver on each typed
  requirement as `required_day`, matched by component type, never meeting
  order. They are run-scoped: the result echoes them as
  `component_required_days`, draft review and the generated
  `/schedules/batch` save send them back as `section_configs`, and both
  re-validate them server-side and reject rows that miss, duplicate, swap or
  move a pinned component. No department rule is saved, and later manual
  plotting is unaffected. Leaving Integrated clears them with a notice; an
  adjustment that would turn Integrated off is refused instead. A course-wide
  Required Day and component days on the same course are rejected.
- **Preferred Room** (optional) is a ranking preference inside an allocation
  tier: the generator tries that room first and falls back to any other
  compatible room. It never moves a course to Saturday, Room TBA or Online to
  keep the room, and a room that is busy at a given time is simply not chosen
  there. The choice list comes from the department's own rooms
  (`RoomAccessPolicy`), filtered to the type the course's face-to-face meeting
  needs — for Integrated Hybrid, a laboratory. The server refuses a room that
  is not available, not reachable this semester, or of the wrong type, using
  the same test as `room_type_match`. Online and field classes take none.

Duration, room and Lecture/Laboratory Required Days follow the panel's
section scope; the course-wide Required Day always applies to every section.

## Generate Schedule fallback priority

After existing schedules and other hard conflicts prune a course's candidates,
regular physical course generation searches the remaining candidates in this order:

1. Monday-Friday candidates using compatible real rooms.
2. Saturday candidates using compatible real rooms.
3. Sunday candidates only when the existing course/session configuration permits them.
4. Room TBA candidates in the same weekday, Saturday, then Sunday order.

Every candidate in a tier is checked before the next tier is opened. Soft room
compactness, day balancing, and timetable quality scores may rank candidates
inside a tier, but cannot move Saturday or Room TBA ahead of a complete feasible
weekday solution. Explicit Schedule Setup rules remain authoritative, so a
forced Saturday course stays on Saturday.

Online lecture candidates use the same Monday-Saturday search tier. Saturday is
considered while online lecture candidates are explored instead of being withheld
until all weekday online candidates fail. This also applies to the online lecture
block inside a hybrid lecture/laboratory candidate; laboratory-only and
physical-only candidates retain the weekday-first order above.

For a course with both lecture and laboratory hours, the lecture component is
not implicitly Hybrid. When Hybrid is not explicitly selected, compatible
lecture rooms are generated first and the online lecture component is retained
only as a lower-priority fallback after those rooms are unavailable. An
explicit Hybrid selection preserves the online lecture plus physical laboratory
configuration. All online candidates remain subject to the department's
concurrent online-meeting limit, including assignments already chosen earlier
in the same year-level generation.


## Applying generation recommendations

Generation advice changes configuration only after explicit selection. Sync and
queued preview requests apply the same selected operations on the server and
regenerate with the existing eligibility, preflight and requirement rules.
Selection does not save schedules or department/course settings. Automatic
retry strategies continue to change only ordering or search seeds, not the user's
configured patterns, meeting shapes, delivery modes or preferred days.

The supported existing operations set/clear a Split pattern, turn off an
Integrated split or a balanced Split, enable/set/disable Hybrid Split, turn off
all Integrated splits in one section, set/clear a delivery-mode pin, enable
Friday/Saturday pairs, or add a preferred day. Turning balanced Split off clears
its pattern and Hybrid selection. Enabling Hybrid Split clears a forced delivery
pin; disabling it keeps the two balanced meetings and pins them On-site.
Selecting Online removes the Hybrid marker while retaining the configured
balanced meeting shape. Other course settings stay in place.

An explicit batch rejects foreign targets, unsupported values, contradictory
changes and stale course eligibility before dispatch. Repeated identical
operations apply once. A batch that changes nothing must be refreshed.
Year-level preferred-day and Friday/Saturday changes include every section in
the run, so the global UI preview and server scope agree. Custom Split patterns
require two different supported days.

Unsupported corrections such as removing a course/configuration reference or
clearing a Required Day are guidance for the existing configuration workflow.
Generated single-meeting fallback metadata is a report, not an Apply operation.
Supported suggestions are still **requires regeneration**: room-capacity
arithmetic, available physical intervals and an incomplete search do not verify
a complete year-level timetable. No new recommendation alternatives or timetable
probes are introduced by this phase. Saving a regenerated draft still requires
fresh validation through the existing save/batch boundary.


## Instructor selection after recommendation retirement

When Course Assignment hands a course from program A to a different program B and **both**
programs have active assigned Program Heads, exclude that course from A's course list,
scheduling choices, and instructor-assignment list, including the source department office.
B retains its existing instructor-assignment workflow. If either program lacks an active
Program Head, retain the existing visibility rules. Course Assignment allows reviewing and
removing the delegation when its active term has final VPAA approval. The backend enforces
these selections and retains saved timetable rows and conflict occupancy. Retained course references are read-only and returned
classes follow their own section assignment. User/assignment changes refresh the filtered lists.

Course Assignment requires an active semester and a timetable with final VPAA approval
in the sender's program or department scope. A newly activated academic period stays
locked until its timetable is approved. Returning to a fully approved period restores access.

Cross-Department shows classes after final VPAA approval of the applicable
offering timetable. Classes in draft, revision, submission or review stay out of
the workspace. Any existing instructor is retained in the saved schedule.
Instructor changes and completion require the assignment stage.

Plain Instructor Assignment links open local staffing in Schedule Management.
A saved Instructor Assignment link with a department points to that offering
department in Cross-Department.

Cross-Department identifies an incoming class using the offering section's
program and the effective semester-specific teaching assignment. This includes
handovers between different programs in the same college. The pending badge
counts one class per section and course when an approved meeting still needs an
instructor. Course Assignment reports the receiver's visible meeting count,
class count and pending class count.

Ranked instructor suggestions and generated conflict reassignment options are
retired. Users choose instructors through the existing manual selection and
assignment workflows, including permitted manual conflict reassignment. Teaching
department/program eligibility, approval-stage restrictions, instructor
availability, overlap refusal and projected unit ceilings still apply to single,
bulk and linked-group saves.

The VPAA creates instructor profiles through **Add Instructor** and views
availability read-only in instructor details. Availability-window editing in
this view is available to non-VPAA users with `schedule.assign_instructor`.

Instructor availability is the employment type's default week plus any windows
added for that instructor. Full-time defaults to Monday-Friday 7:00 AM-8:30 PM;
part-time defaults to Monday-Friday 5:30-8:30 PM and Saturday 7:00 AM-8:30 PM.
Added windows extend the default (for example a part-timer's 7:00-11:00 AM
weekday block), may not overlap the default or each other, and several may exist
on one day. Every meeting must fit inside the combined hours, on assignment,
manual plotting with an instructor, room transfers and conflict resolution.
Generated classes are unassigned, so availability applies once an instructor is
chosen. Editing added windows is refused when it would take away coverage for a
class already assigned in the active semester. An edit can save while an older
conflict remains, and the availability panel lists those classes for review.
An editor opened before another availability save must review the newer windows
before saving. Employment-type changes still require coverage for all active
assigned classes. The old override flag never permits a conflicting
assignment. Instructor-only changes retain their current validation scope and do
not acquire placement checks unrelated to the assignment.

Conflict placement suggestions keep the assigned instructor and validate every
affected kept or moved meeting. Applying a suggestion revalidates current saved
state atomically; its preview does not authorize saving. A bounded search with no
suggestion means manual review is needed, not that every possible fix was ruled
out. Faculty records, teaching history and load accounting remain available.


## Manual placement room validation and save status

Manual placement checks physical-room selections only for active on-site
meetings. A second meeting participates when a two-day pattern is selected and
its duration is positive; single meetings and consecutive runs ignore retained
second-meeting fields. Room TBA remains restricted to laboratory meetings.
The modal must not report readiness while a save-validation error is present.
Save errors remain retryable, and placement-quality preferences do not block saving.

## Consecutive Days contact hours

A Consecutive Days run repeats the course's full Total Hours on every selected
day; the days do not share them. PRAC 101 at 6 hours on 3 days meets
**6 hours/day × 3 days = 18 hours**, in Generate Schedule and Manual Plotting
alike. Any day count from two up is allowed: there is no divisibility rule, so
8 hours on 3 days is 24 hours. The course's own Total Hours and academic units
are never multiplied.

The weekly duration ceiling for a section and course is the course's Total
Hours times the number of linked run meetings (rows in one split group carrying
the `consecutive:N` marker), never more than N. A lone or unlinked row carrying
a marker keeps the single allowance; creating or editing a whole group requires
exactly N linked meetings at one time and mode. A batch save judges a run's rows
together, so every day is checked against the run total. Other shapes keep
their existing per-row duration checks. Existing saved runs are not resized;
replot or regenerate them to apply the full daily length.

Dragging a saved Consecutive Days meeting, selecting it and clicking a new slot,
or resolving its conflict with a move updates only that meeting. Other meetings
keep their days, times, rooms, and approval state. Matching start/end times are
required when forming the run, but do not force its later individual moves to
move siblings. Meeting count, delivery mode, different-day and configured meeting
day rules remain enforced. Stationary siblings remain occupied for room,
instructor and section conflict checks. Explicit whole-group editing and
generation keep their existing workflow.

## Explicit session enhancements (recommendation integration Phase 6)

Manual Placement, Draft Review and Generate share the same enhancement policy
and complete-group placement checks. A Regular lecture-only class can be offered
two equal, matching-time Split meetings when no full-length placement was found.
Its selected duration is retained, must split evenly on the half-hour grid, and
must fit the course contact-hour ceiling. On-site stays on-site; Regular Online
stays online and displays **Online (All)**. These options address fragmented
time, not an aggregate physical room-time deficit.

An eligible major's Integrated On-site group can explicitly change its lecture
to online while retaining an on-site laboratory and both component durations.
The option is labelled **Integrated Hybrid** and explains the delivery change.
It is offered only if the original on-site group has no placement and a complete
hybrid group passes validation. An unavailable laboratory cannot be solved by
moving the lecture online. This explicit choice changes the selected delivery;
no retry or recommendation lookup clears that choice automatically.

Field courses, Consecutive Days runs and already-split classes do not acquire
these reshapes. Required Days, permitted days, fixed patterns, operating hours,
room eligibility and section/instructor occupancy still apply. Online is shared,
so other sections taking the same course online at the same time do not block a
reshape. A search with no result is bounded evidence, not proof that
every possible timetable is impossible.

Generate's balanced-Split enhancement probe and the CSP solver use the same
day-pair policy: prefer the eligible MW/TTh pairs and explicitly enabled
Friday/Saturday pair. If explicit Preferred Days exclude all those pairs, try
other permitted spaced pairs before adjacent pairs. Sunday still requires the
department setting, and every proposed group must pass the existing constraints.
When a Manual session-alternative check returns no options for a class with a
Required Day, the UI explains that two-day alternatives need different days.
It does not clear the Required Day or treat a failed request as an empty result.

Manual users request session alternatives explicitly and stage one complete
option before using the existing save action. Draft Review replaces the affected
course rows and rechecks the draft. Generate applies one selected enhancement
and regenerates; its group witness is not a verified year-level timetable.
`enable_balanced_split` preserves delivery and duration settings;
`set_integrated_hybrid` explicitly changes only the target's Integrated delivery.
Both operations are excluded from combined Apply all requests until a combined
timetable probe exists. The UI and server reject mixing one with another
adjustment; existing legacy combination checks remain. Recommendations never
write schedules, instructor assignments or per-run rules.

## Recommendation selection and compatibility

Manual Best Match order, meeting pairing and complete-group feasibility come from
the shared backend placement provider. Frontend day/room browsing filters do not
prove a placement valid. Generate uses the shared policy's versioned selection
metadata to prioritize untried options before failed attempts, then by impact;
ties retain provider order. Skipping a retry because time expired does not count
as trying that adjustment. Unsupported operations, invalid adjustment values,
resolved recommendations and advice without adjustments are not applicable.

Selection metadata describes a recommendation, not authorization or a verified
year-level timetable. Applying still requires explicit user selection and current
server validation. The UI additionally refuses operations its preview does not
understand. Stored results without recognized metadata retain the legacy display
adapter and the same application safeguards. No adapter automatically changes
settings, persists rows or restores retired instructor recommendations.

Restore validation also covers retained room home-program allocations and course teaching-department, teaching-program, and delegated-source program references. Restore those archived parents first; restoring a child must not silently discard its assignments.

## Curriculum creation and activation

Manual creation and document import both save new curricula as **Active**. Existing curricula keep their status and section assignments. From the Curriculum list, users can deactivate an active curriculum or archive a deactivated one. Schedules plotted from the curriculum for active sections in the active academic semester block both actions. Curricula used only in earlier semesters can be deactivated and archived with their schedules and section assignments intact.

## Curriculum document import

Implemented from [curriculum_document_import_plan](curriculum_document_import_plan.md). Routes: `GET/PUT /api/curriculum-import-settings`, `POST /api/curriculum-imports/validate`, `POST /api/curriculum-imports`, all behind `capability:curriculum.manage`; the UI is `/{secretary|director|program_head}/curriculum/import`.

- Leaving the import page with an unsaved draft prompts the reviewer to discard it or keep editing.

- The curriculum uploader reads PDFs with selectable text and Excel workbooks (.xlsx) in the browser. The limits are 10 MiB per file, 50 pages per PDF, and 5,000 rows per table. The server receives the reviewed JSON draft and a client-declared SHA-256, not the file, so it validates domain integrity but cannot re-prove the draft against the source.
- An import creates a **new, active** curriculum in the importer's department. Program Heads import only into their own program. Section assignment is a separate action.
- The unique internal `curriculum.code` is assigned by the server and cannot be supplied (`metadata.code` is rejected): program code, then major if any, then the effective school year's start year (`BSIT-2020`); the department code replaces the program when none is selected; `-2`, `-3`, … is appended when taken. Validation previews it, and the commit assigns it again inside the transaction. The CMO number and series are stored separately. Manually created curricula keep their editable code.
- Terms stay `1` First Semester, `2` Second Semester, `3` Summer. A term comes only from the document's own label or Summer heading, never from column order or code. An absent Summer is not created; an explicitly empty group is reported and not created.
- Source values and reviewer values are kept separately. Every difference between them (code, title, credits), every extraction flag (look-alike codes, blank or merged numeric cells), every printed-versus-calculated group total mismatch, every group without a printed total, and every category override is a **required review**: import is blocked until the reviewer records a reason. Nothing is silently repaired or dropped.
- Prerequisites are `none`, confirmed `courses` (draft rows, with an explicit all/any connector when there are several), or a recorded `condition`. Unreviewed source text blocks import. Self-references and cycles are errors; references to the same or a later term are flagged for review, not converted into co-requisites. Conditions are recorded, not enforced.
- Department classification rules normalize course codes by trimming, collapsing whitespace, and uppercasing. An exact rule matches the complete code and takes priority over prefix rules. Among prefixes, the longest literal match supplies the default. For example, with prefix `IT` set to Major and exact `IT 101` set to Minor, `IT 1010` still follows the `IT` prefix. An explicit category selection takes precedence. Imports and direct course creation require a choice when no rule matches. In the manual curriculum batch form, the Major default applies to unmatched new courses and an automatic choice retains a reused course's stored category.
- Import looks for the same normalized code in the curriculum's program catalog. A curriculum with no selected program uses the department-wide catalog. When category and credits match, the existing course is reused unchanged. Category and credit mismatches and archived matches block the import.
- Credits stay in whole units (the course schema is integer); fractional credits are rejected. New courses store credits in the legacy `lecture_hours`/`lab_hours`/`units` fields exactly as manual encoding does, so scheduling behaves identically. Per-placement minutes are frozen from the department's rates (`lecture_minutes = lec × rate`, `laboratory_minutes = lab × rate`; total credits are independent of minutes).
- The scheduler still uses the legacy 60/180 minutes-per-unit derivation. Saving other rates is allowed, but every import under them must acknowledge that the recorded minutes are not yet used for scheduling.
- A row describing total hours (for example `Practicum (486 hours)`) must have an explicit basis: `weekly` from credits, or `total_hours` (no weekly minutes). Both require review. Weekly hours are never inferred from total hours. The scheduler does not yet honour `total_hours`; such a course would still be scheduled from its credits, so it should not be scheduled until a supported basis exists.
- **Import Curriculum** opens classification rules before file upload. The department Secretary and Program Heads can edit the shared department rules and conversion rates. Directors can review the settings and continue if they have a program they can import into. When every program has a Program Head, the Secretary can still save settings and Program Heads handle the imports. **Import settings** reopens the settings during the import. Saving replaces rates and rules atomically with an expected revision and rejects duplicate normalized values within each match type. Confirmation applies when a longer prefix sets a different category from a shorter prefix. Saving refreshes rule-based categories and default class hours in the current draft. Manual categories and custom rates take precedence. The server checks the current settings when users validate on **Review and import** and again when they confirm the import.
- Commit reruns authorization and validation inside one transaction with the department row locked, rejects a changed settings revision or a changed draft/catalog fingerprint (409), and rolls back everything on any failure. A repeated `request_key` with the same body returns the recorded outcome; with a different body it conflicts.

## Person names: title and credentials

- Accounts (`users`) and instructor profiles (`faculties`) keep the structured name fields (first, middle name/initial, last, generational suffix `Jr.`, `Sr.`, `II`–`V`) plus two optional display fields: `honorific_prefix` (a title chosen from `PersonName::HONORIFIC_PREFIXES`, served by `GET /api/name-options` and the profile payload) and `credentials` (free text such as `DM` or `PhD, EdD`, at most 100 characters, trimmed with inner whitespace collapsed, capitalization and punctuation kept). Credentials are never merged into the suffix, interpreted, or used to assign a title.
- Display format is `Dr. Juan P. Dela Cruz Jr., DM`; rosters use `Dela Cruz, Dr. Juan P. Jr., DM`. Backend `PersonName::format` and frontend `formatPersonName`/`formatPersonListName` are the shared formatters, built from the structured fields, never by parsing a display name. `users.name` is recomposed from the fields on every account/profile save.
- Surname sorting and duplicate-instructor detection use first/middle/last/suffix only; titles and credentials never affect them. Frozen historical names (archived teaching history, schedule descriptors, signatory snapshots) are not rewritten.
- On the user, faculty, and profile update endpoints an omitted title/credentials field is left unchanged and an explicit `null` clears it.
- Account → instructor sync carries both fields. A value on the account wins; a value cleared on the account in that save clears the profile; otherwise a value already on the profile (for example, a roster instructor being linked) is kept and copied onto the account. Editing a linked instructor's title/credentials (VPAA only, as with other name fields) updates the account too.
