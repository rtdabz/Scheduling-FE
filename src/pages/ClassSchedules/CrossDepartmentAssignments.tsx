import { useMemo, useState } from 'react';
import { CheckCircle2, Pencil, UserCheck } from 'lucide-react';
import InstructorAssignment, { type InstructorAssignmentActionData } from './InstructorAssignment';
import type { DraftScope } from './SchedulerPanel/hooks/useInstructorAssignmentDraft';
import AutoAssignModal from './SchedulerPanel/Modals/AutoAssignModal';
import { createFacultyConflictCheck } from './SchedulerPanel/hooks/useConflict';
import { isMajorSubject, subjectForSchedule } from './SchedulerPanel/facultyEligibility';
import type { ScheduleItem } from './SchedulerPanel/types';
import { instructorMeetingGroupKey } from './SchedulerPanel/instructorAssignmentScope';
import WorkflowGuideButton from '../../components/help/WorkflowGuideButton';
import LoadingSpinner from '../../components/ui/LoadingSpinner';
import { useToast } from '../../context/ToastContext';
import { withProBonoConfirmation } from '../../lib/proBonoConfirmation';
import api from '../../lib/api';
import { apiErrorMessage, apiErrorStatus } from '../../lib/apiError';
import { publishLiveTopics } from '../../lib/liveUpdates';

export default function CrossDepartmentAssignments() {
  return (
    <div className="space-y-3">
      <WorkflowGuideButton id="cross-department-guide" guideId="cross-department-assignment" />
      <InstructorAssignment
        scrollableTimetable={false}
        workflowGuideId="cross-department-assignment"
        renderWorkspaceActions={(data) => (
          <CrossDepartmentActions key={`${data.semesterId}:${data.workspace.selectedDepartmentId}`} {...data} />
        )}
      />
    </div>
  );
}

type UpdatedSchedules = Parameters<InstructorAssignmentActionData['onUpdated']>[0];

function CrossDepartmentActions({
  workspace, semesterId, departmentId, programId, subjects, faculties, schedules, bookings, departments, writableProgramIds, onUpdated,
}: InstructorAssignmentActionData) {
  const { toast, confirm } = useToast();
  const [isOpen, setIsOpen] = useState(false);
  const [saving, setSaving] = useState<'bulk' | 'completion' | null>(null);
  const { selectedDepartmentId, completionScheduleIds, allAssigned, assignmentDone } = workspace;

  const editableSchedules = useMemo(() => {
    const completionIds = new Set(completionScheduleIds.map(String));
    const lockedGroups = new Set(schedules
      .filter((schedule) => completionIds.has(schedule.id) && schedule.facultyAssignmentDone)
      .map(instructorMeetingGroupKey));
    return schedules.filter((schedule) => completionIds.has(schedule.id) && !lockedGroups.has(instructorMeetingGroupKey(schedule)));
  }, [completionScheduleIds, schedules]);
  const editableIds = useMemo(() => new Set(editableSchedules.map((schedule) => schedule.id)), [editableSchedules]);
  const programHeadOnlyIds = useMemo(() => {
    const ids = new Set<string>();
    if (writableProgramIds === null) return ids;
    const subjectById = new Map(subjects.map((subject) => [subject.id, subject]));
    for (const schedule of editableSchedules) {
      if (schedule.departmentId !== departmentId) continue;
      const subject = subjectForSchedule(subjectById.get(schedule.courseId), schedule);
      if (!subject || !isMajorSubject(subject)) continue;
      const program = subject.teachingProgramId
        ?? (subject.teachingDepartmentId == null ? subject.programId ?? schedule.programId : null);
      if (program != null && !writableProgramIds.includes(Number(program))) ids.add(schedule.id);
    }
    return ids;
  }, [departmentId, editableSchedules, subjects, writableProgramIds]);
  const canManageScheduleFaculty = (schedule: ScheduleItem) => editableIds.has(schedule.id) && !programHeadOnlyIds.has(schedule.id);
  const eligibleFaculties = useMemo(
    () => faculties.filter((faculty) => departmentId !== null && Number(faculty.departmentId) === departmentId
      && (programId === null || Number(faculty.programId) === programId)),
    [departmentId, faculties, programId],
  );
  const checkFacultyConflict = useMemo(
    () => createFacultyConflictCheck(editableSchedules, bookings, eligibleFaculties, departments),
    [bookings, departments, editableSchedules, eligibleFaculties],
  );
  const draftScope = useMemo<DraftScope | null>(
    () => semesterId !== null && departmentId !== null && selectedDepartmentId !== null
      ? { semesterId, departmentId, context: `cross_department:${selectedDepartmentId}` } : null,
    [departmentId, selectedDepartmentId, semesterId],
  );

  const canUpdateCompletion = semesterId !== null && completionScheduleIds.length > 0;
  const canOpen = semesterId !== null && !assignmentDone && editableIds.size > programHeadOnlyIds.size;
  const saveAssignments = async (assignments: { scheduleIds: string[]; facultyId: string | null }[]) => {
    if (!canOpen || saving || assignments.length === 0 || assignments.some(({ scheduleIds, facultyId }) =>
      scheduleIds.length === 0 || scheduleIds.some((id) => !editableIds.has(id) || programHeadOnlyIds.has(id))
      || (facultyId !== null && !eligibleFaculties.some((faculty) => faculty.id === facultyId)),
    )) return false;

    const removing = assignments[0].facultyId === null;
    setSaving('bulk');
    try {
      const response = await withProBonoConfirmation(confirm, (confirmation) =>
        api.patch<{ schedules?: UpdatedSchedules; schedules_updated?: number }>('/schedules/batch-faculty', {
          expected_active_semester_id: semesterId,
          assignments: assignments.map(({ scheduleIds, facultyId }) => ({
            schedule_ids: [...new Set(scheduleIds)].map(Number),
            faculty_id: facultyId === null ? null : Number(facultyId),
          })),
          ...confirmation,
        }));
      if (!response) return false;
      const { data } = response;
      onUpdated(data.schedules ?? []);
      const assignedCount = data.schedules_updated ?? assignments.reduce((total, assignment) => total + assignment.scheduleIds.length, 0);
      if (removing) toast.success('Instructor Removed', 'The class no longer has an instructor and can be assigned again.');
      else toast.success('Auto-Assign Complete', `${assignedCount} schedule${assignedCount === 1 ? '' : 's'} assigned successfully.`);
      return true;
    } catch (error) {
      if (apiErrorStatus(error) === 409) publishLiveTopics(['assignments']);
      else onUpdated();
      toast.error(
        removing ? 'Unable to remove instructor' : 'Auto-Assign Failed',
        apiErrorMessage(error, removing ? 'Please try again.' : 'The assignments could not be completed.'),
      );
      return false;
    } finally {
      setSaving(null);
    }
  };

  const handleDoneToggle = async () => {
    if (saving || !canUpdateCompletion || (!assignmentDone && !allAssigned)) return;
    const done = !assignmentDone;
    setSaving('completion');
    try {
      const { data } = await api.patch<{ schedules?: UpdatedSchedules }>('/schedules/batch-faculty-done', {
        ids: completionScheduleIds, done, expected_active_semester_id: semesterId,
      });
      onUpdated(data.schedules ?? []);
      toast.success(
        done ? 'Instructor Assignment Done' : 'Instructor Assignment Editing',
        done ? 'The receiving department can now view the assigned instructors.' : 'Instructor assignments are editable again.',
      );
    } catch (error) {
      if (apiErrorStatus(error) === 409) publishLiveTopics(['assignments']);
      toast.error('Unable to update instructor assignment', apiErrorMessage(error, 'Please try again.'));
    } finally {
      setSaving(null);
    }
  };
  const isUpdatingDone = saving === 'completion';

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        disabled={!canOpen || Boolean(saving)}
        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#C9952A] bg-[#C9952A] px-3 text-xs font-bold text-[#36060b] transition-colors hover:border-[#F5C842] hover:bg-[#F5C842] disabled:cursor-not-allowed disabled:opacity-50"
      >
        <UserCheck className="h-3.5 w-3.5" />
        <span>Assign</span>
      </button>
      {assignmentDone ? (
        <button
          type="button"
          onClick={() => { void handleDoneToggle(); }}
          disabled={Boolean(saving) || !canUpdateCompletion}
          title="Reassign instructors for this timetable"
          className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#C9952A] px-3 text-xs font-black text-white shadow-sm transition hover:bg-[#b8841f] disabled:cursor-wait disabled:opacity-70"
        >
          {isUpdatingDone ? <LoadingSpinner className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
          {isUpdatingDone ? 'Unlocking...' : 'Reassignment'}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => { void handleDoneToggle(); }}
          disabled={Boolean(saving) || !allAssigned || !canUpdateCompletion}
          title={!allAssigned ? 'Assign all instructors before marking done' : undefined}
          className="inline-flex h-9 items-center gap-2 rounded-xl border border-[#4e0a10] bg-white px-3 text-xs font-black text-[#4e0a10] shadow-sm transition hover:bg-[#4e0a10]/5 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isUpdatingDone ? <LoadingSpinner className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
          {isUpdatingDone ? 'Updating...' : 'Done Assigning'}
        </button>
      )}
      <AutoAssignModal
        isOpen={isOpen && !assignmentDone}
        onClose={() => setIsOpen(false)}
        schedules={editableSchedules}
        subjects={subjects}
        faculties={eligibleFaculties}
        departmentId={departmentId}
        programId={programId}
        facultyActionSlotId={saving === 'bulk' ? 'bulk' : null}
        canManageScheduleFaculty={canManageScheduleFaculty}
        isProgramHeadOnlyMajorSchedule={(schedule) => programHeadOnlyIds.has(schedule.id)}
        checkFacultyConflict={checkFacultyConflict}
        onAssign={saveAssignments}
        onRemoveAssignment={(scheduleIds) => saveAssignments([{ scheduleIds, facultyId: null }])}
        draftScope={draftScope}
        prepareDraft={canOpen}
      />
    </>
  );
}
