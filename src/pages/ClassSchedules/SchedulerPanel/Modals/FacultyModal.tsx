import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CalendarDays, ChevronDown, Clock, MapPin, User, UserCheck, X } from "lucide-react";
import CourseCategoryBadge from "../../../../components/curriculum/CourseCategoryBadge";
import EmploymentBadge from "../EmploymentBadge";
import InstructorPickerModal from "./InstructorPickerModal";
import { eligibleFacultiesForSubject, majorTeachingDepartmentId, requiredTeachingProgramId, subjectForSchedule } from "../facultyEligibility";
import { AVAILABILITY_WARNING_TITLE, isAvailabilityWarning } from "../../../../lib/availabilityWindows";
import { isFacultyLoadBlocked, proBonoStatusOf } from "../../../../lib/facultyLoad";
import { useModalScrollLock } from "../../../../hooks/useModalScrollLock";
import type { FacultyAssignmentPopupState, ScheduleItem, Subject, Faculty } from "../types";

interface FacultyModalProps {
  facultyAssignmentPopup: FacultyAssignmentPopupState | null;
  facultyActionSlotId: string | null;
  schedules: ScheduleItem[];
  popupConflictWarning: string;
  popupValidationError: string;
  setFacultyAssignmentPopup: (value: FacultyAssignmentPopupState | null) => void;
  handlePopupFacultyChange: (facultyId: string) => void;
  handleAssignFaculty: (e: React.FormEvent) => void;
  handleRemoveFaculty: () => void;
  canManageScheduleFaculty: (schedule: ScheduleItem) => boolean;
  getFacultyRestrictionMessage: (schedule: ScheduleItem) => string;
  /** True for a major class only its Program Head may staff: the edit controls are hidden, not just disabled. */
  isProgramHeadOnlyMajorSchedule?: (schedule: ScheduleItem) => boolean;
  checkFacultyConflict: (facultyId: string, scheduleId: string) => string | null;
  subjects: Subject[];
  faculties: Faculty[];
}

export default function FacultyModal({
  facultyAssignmentPopup,
  facultyActionSlotId,
  schedules,
  popupConflictWarning,
  popupValidationError,
  setFacultyAssignmentPopup,
  handlePopupFacultyChange,
  handleAssignFaculty,
  handleRemoveFaculty,
  canManageScheduleFaculty,
  getFacultyRestrictionMessage,
  isProgramHeadOnlyMajorSchedule,
  checkFacultyConflict,
  subjects,
  faculties,
}: FacultyModalProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [pickerScheduleId, setPickerScheduleId] = useState<string | null>(null);
  const closePicker = useCallback(() => setPickerScheduleId(null), []);
  const isOpen = Boolean(facultyAssignmentPopup);
  const isSavingFaculty = Boolean(facultyAssignmentPopup && facultyActionSlotId === facultyAssignmentPopup.scheduleId);
  useModalScrollLock(isOpen);

  useEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();
    return () => { if (opener?.isConnected) opener.focus(); };
  }, [isOpen]);

  useEffect(() => {
    if (!facultyAssignmentPopup) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isSavingFaculty && pickerScheduleId !== facultyAssignmentPopup.scheduleId) {
        setFacultyAssignmentPopup(null);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [facultyAssignmentPopup, isSavingFaculty, pickerScheduleId, setFacultyAssignmentPopup]);

  if (!facultyAssignmentPopup) return null;

  const schedule = schedules.find((item) => item.id === facultyAssignmentPopup.scheduleId);
  if (!schedule) return null;

  const subject = subjectForSchedule(subjects.find((item) => item.id === schedule.subjectId), schedule);
  const selectedFaculty = faculties.find((faculty) => faculty.id === facultyAssignmentPopup.facultyId);
  const canManageFaculty = canManageScheduleFaculty(schedule);
  const restrictionMessage = getFacultyRestrictionMessage(schedule);
  const programHeadOnly = isProgramHeadOnlyMajorSchedule?.(schedule) ?? false;
  const assignedTeachingDepartmentLabel = subject?.teachingDepartmentCode
    ? `${subject.teachingDepartmentCode} Only`
    : subject?.teachingDepartmentName
    ? `${subject.teachingDepartmentName} Only`
    : "Assigned Department Only";
  const hasAssignedTeachingDepartment = Boolean(subject?.teachingDepartmentId);
  const eligibleFaculties = eligibleFacultiesForSubject(faculties, subject, schedule.departmentId ?? null);
  const requiredProgramId = requiredTeachingProgramId(subject);
  const programRestrictionNote = requiredProgramId === null
    ? null
    : eligibleFaculties.length === 0
      ? `No instructor in the ${subject?.programCode ?? "assigned"} program is available for this major yet — set the program on the instructor's profile first.`
      : `Only ${subject?.programCode ?? "the assigned"} program instructors can teach this major.`;
  const isSameAssignedFaculty = Boolean(schedule.facultyId && facultyAssignmentPopup.facultyId === schedule.facultyId);
  const courseFacultyIds = new Set(schedules.filter((item) =>
    item.semesterId === schedule.semesterId && item.sectionId === schedule.sectionId && item.subjectId === schedule.subjectId
  ).map((item) => item.facultyId));
  const incomingUnits = Number(subject?.units ?? schedule.totalUnits ?? 0);
  const selectedCeiling = selectedFaculty?.unitCeiling ?? 0;
  const selectedAssigned = selectedFaculty?.staffingAssignedUnits ?? selectedFaculty?.assignedUnits;
  const proBonoStatus = selectedFaculty?.unitCeiling != null && selectedAssigned != null
    && !isSameAssignedFaculty && !courseFacultyIds.has(selectedFaculty.id)
    ? proBonoStatusOf(selectedAssigned, selectedCeiling, incomingUnits, selectedFaculty.hasConfirmedProBono)
    : "within";
  const loadBlocked = isFacultyLoadBlocked(proBonoStatus);
  const meetingSchedules = schedules
    .filter((item) =>
      item.semesterId === schedule.semesterId &&
      item.sectionId === schedule.sectionId &&
      item.subjectId === schedule.subjectId
    )
    .sort((left, right) => left.dayIndex - right.dayIndex || left.startSlot - right.startSlot);
  const meetingLabel = (meeting: ScheduleItem) => {
    if (meeting.meetingType === "laboratory") return "Laboratory";
    if (meeting.meetingType === "lecture" && meeting.mode === "online") return "Online Lecture";
    if (meeting.meetingType === "lecture") return "Lecture";
    const laboratorySlots = Number(subject?.labHours ?? 0) * 2;
    if (laboratorySlots > 0 && meeting.durationSlots === laboratorySlots) return "Laboratory";
    return meeting.mode === "online" ? "Online Lecture" : "Session";
  };
  const meetingDuration = (meeting: ScheduleItem) => {
    const durationMinutes = Math.max(0, meeting.durationSlots) * 30;
    const hours = Math.floor(durationMinutes / 60);
    const minutes = durationMinutes % 60;
    return minutes === 0 ? `${hours} hr${hours === 1 ? "" : "s"}` : `${hours} hr ${minutes} min`;
  };
  const meetingRoom = (meeting: ScheduleItem) => meeting.mode === "online" ? "Online" : meeting.roomName || "Room TBA";
  const shortDay = (day: string) => ({
    Monday: "Mon",
    Tuesday: "Tue",
    Wednesday: "Wed",
    Thursday: "Thur",
    Friday: "Fri",
    Saturday: "Sat",
    Sunday: "Sun",
  } as Record<string, string>)[day] ?? day.slice(0, 3);

  return (
    <div
      className="scheduler-dialog-overlay fixed inset-0 z-[65] flex items-center justify-center overflow-y-auto"
      onClick={(event) => { if (event.target === event.currentTarget && !isSavingFaculty) setFacultyAssignmentPopup(null); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="faculty-modal-title"
        aria-describedby="faculty-modal-desc"
        aria-busy={isSavingFaculty}
        className="scheduler-dialog w-full max-w-[34rem] overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-200"
      >
        <div className="scheduler-dialog-header flex justify-between items-start gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="scheduler-dialog-icon"><UserCheck className="w-5 h-5" /></span>
            <div className="min-w-0">
              <p className="scheduler-dialog-eyebrow">Instructor assignment</p>
              <h3 id="faculty-modal-title" className="scheduler-dialog-title">Assign Instructor</h3>
              <p id="faculty-modal-desc" className="scheduler-dialog-description">
                Choose the eligible instructor for this scheduled subject.
              </p>
            </div>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={() => setFacultyAssignmentPopup(null)}
            disabled={isSavingFaculty}
            aria-label="Close instructor assignment dialog"
            className="scheduler-dialog-close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleAssignFaculty} className="min-h-0 flex flex-1 flex-col">
          <div className="scheduler-dialog-body min-h-0 flex-1 overflow-y-auto space-y-4">
          {subject && (
            <section className="rounded-xl border border-[#4e0a10]/10 bg-[#4e0a10]/5 px-4 py-3">
              <div className="flex flex-col gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-base font-extrabold text-gray-900">{subject.code}</p>
                    <span className="text-xs bg-white text-gray-600 rounded-full border border-gray-200 px-2 py-0.5 font-bold">
                      {subject.units} units
                    </span>
                    <CourseCategoryBadge category={subject.category} />
                  </div>
                  <p className="mt-0.5 truncate text-sm text-gray-500" title={subject.name}>{subject.name}</p>
                </div>

                <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-[#4e0a10]/10 pt-3 sm:grid-cols-4">
                  <div className="min-w-0">
                    <p className="text-xs font-bold uppercase tracking-wider text-gray-400">Section</p>
                    <p className="mt-0.5 truncate text-sm font-bold text-gray-800">{schedule.sectionName}</p>
                  </div>
                  <div className="min-w-0 sm:col-span-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-gray-400">Sessions</p>
                    <div className="mt-1 space-y-1.5">
                      {meetingSchedules.map((meeting) => (
                        <div key={meeting.id} className="grid grid-cols-[auto_1fr_auto] items-center gap-2 text-sm font-bold text-gray-800">
                          <span className="rounded-md bg-white px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-[#4e0a10]">{meetingLabel(meeting)}</span>
                          <span className="truncate">{shortDay(meeting.day)} {meeting.startTime} - {meeting.endTime}</span>
                          <span className="truncate text-xs font-semibold text-gray-500">{meetingRoom(meeting)} · {meetingDuration(meeting)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </section>
          )}

          <section className="rounded-xl border border-gray-100 bg-white p-3 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <label className="text-sm font-bold text-gray-700 uppercase tracking-wide">
                Eligible Instructor
              </label>
              {!canManageFaculty && hasAssignedTeachingDepartment ? (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-slate-500">
                  {assignedTeachingDepartmentLabel}
                </span>
              ) : schedule.facultyId && (
                <span className="rounded-full bg-[#C9952A]/10 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-[#7a4c08]">
                  Assigned
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={isSavingFaculty || !canManageFaculty}
              onClick={() => setPickerScheduleId(schedule.id)}
              aria-haspopup="dialog"
              className={`relative flex w-full items-center gap-2 rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-8 text-left text-sm font-semibold text-gray-700 outline-none transition-all hover:border-[#4e0a10]/40 focus:border-[#4e0a10] focus:ring-2 focus:ring-[#4e0a10]/20 ${
                isSavingFaculty || !canManageFaculty ? "cursor-not-allowed opacity-70" : ""
              }`}
            >
              <User className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              {selectedFaculty ? (
                <>
                  <span className="truncate">{selectedFaculty.name}</span>
                  <EmploymentBadge type={selectedFaculty.employmentType} />
                  {isSameAssignedFaculty && schedule.proBono && (
                    <span className="shrink-0 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-xs font-semibold text-amber-800">Pro-Bono</span>
                  )}
                </>
              ) : (
                <span className="truncate text-gray-400">{canManageFaculty ? "Select an instructor" : restrictionMessage}</span>
              )}
              <ChevronDown className="w-4 h-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            </button>

            {canManageFaculty && programRestrictionNote && (
              <p className="text-xs font-semibold text-[#7a4c08]">{programRestrictionNote}</p>
            )}

            <div className="grid grid-cols-1 gap-2 text-xs text-gray-500">
              {meetingSchedules.map((meeting) => (
                <div key={meeting.id} className="grid grid-cols-1 gap-2 sm:grid-cols-[0.8fr_1fr_1fr]">
                  <div className="flex min-w-0 items-center gap-2 rounded-lg bg-gray-50 px-3 py-2">
                    <CalendarDays className="w-3.5 h-3.5 shrink-0 text-[#4e0a10]" />
                    <span className="truncate">{shortDay(meeting.day)}</span>
                  </div>
                  <div className="flex min-w-0 items-center gap-2 rounded-lg bg-gray-50 px-3 py-2">
                    <Clock className="w-3.5 h-3.5 shrink-0 text-[#4e0a10]" />
                    <span className="truncate">{meeting.startTime} - {meeting.endTime}</span>
                  </div>
                  <div className="flex min-w-0 items-center gap-2 rounded-lg bg-gray-50 px-3 py-2">
                    <MapPin className="w-3.5 h-3.5 shrink-0 text-[#4e0a10]" />
                    <span className="truncate">{meetingLabel(meeting)} · {meetingRoom(meeting)} · {meeting.mode === "online" ? "Online" : "Face-to-face"} · {meetingDuration(meeting)}</span>
                  </div>
                </div>
              ))}
            </div>

            {!canManageFaculty && (
              <p className="text-xs font-semibold text-slate-500">
                {programHeadOnly
                  ? `${restrictionMessage} You can view the assignment.`
                  : `${restrictionMessage} You can view the assignment, but only that department can change the instructor.`}
              </p>
            )}
          </section>

          {popupConflictWarning && (
            <div className="flex items-start gap-2 p-3 bg-orange-50 border border-orange-200 rounded-xl text-orange-800">
              <AlertTriangle className="w-4 h-4 shrink-0 text-orange-600 mt-0.5" />
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-orange-900">{isAvailabilityWarning(popupConflictWarning) ? AVAILABILITY_WARNING_TITLE : "Conflict found"}</div>
                <div className="text-[10px] font-semibold mt-0.5 leading-relaxed">{popupConflictWarning}</div>
                <div className="text-[10px] font-semibold mt-1 leading-relaxed">
                  This instructor cannot be assigned here. Choose another instructor or move the class.
                </div>
              </div>
            </div>
          )}

          {(proBonoStatus === "pro_bono" || proBonoStatus === "confirm_pro_bono") && selectedFaculty && (
            <div className="flex items-start gap-2 p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider">Pro-Bono assignment</div>
                <div className="text-[10px] font-semibold mt-0.5 leading-relaxed">
                  {proBonoStatus === "confirm_pro_bono"
                    ? `${selectedFaculty.name} would carry ${(selectedAssigned ?? 0) + incomingUnits} of ${selectedCeiling} units. Confirm to save this as the instructor’s final Pro-Bono assignment.`
                    : `This class brings ${selectedFaculty.name} to the ${selectedCeiling}-unit limit and will be marked Pro-Bono.`}
                </div>
              </div>
            </div>
          )}

          {loadBlocked && selectedFaculty && (
            <div className="flex items-start gap-2 p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider">Workload limit</div>
                <div className="text-[10px] font-semibold mt-0.5 leading-relaxed">
                  {proBonoStatus === "pro_bono_used"
                    ? `${selectedFaculty.name} already has a final Pro-Bono assignment. Choose another instructor.`
                    : `${selectedFaculty.name} would carry ${(selectedAssigned ?? 0) + incomingUnits} of ${selectedCeiling} units. Choose another instructor.`}
                </div>
              </div>
            </div>
          )}

          {popupValidationError && (
            <div className="flex items-center gap-1.5 p-2 bg-rose-50 border border-rose-200 rounded-xl text-rose-700">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span className="text-[10px] font-semibold">{popupValidationError}</span>
            </div>
          )}

          </div>
          {!programHeadOnly && <div className="scheduler-dialog-footer flex gap-2 max-sm:flex-col">
            <button
              type="submit"
              disabled={isSavingFaculty || !canManageFaculty || isSameAssignedFaculty || Boolean(popupConflictWarning) || loadBlocked}
              data-variant="primary"
              className="scheduler-dialog-button flex-1"
            >
              {isSavingFaculty ? (
                <>
                  <LoadingSpinner className="w-3.5 h-3.5" />
                  Saving...
                </>
              ) : (
                isSameAssignedFaculty ? "Already Assigned" : "Assign Instructor"
              )}
            </button>
            {schedule.facultyId && (
              <button
                type="button"
                onClick={handleRemoveFaculty}
                disabled={isSavingFaculty || !canManageFaculty}
                data-variant="danger"
                className="scheduler-dialog-button"
              >
                {isSavingFaculty ? <LoadingSpinner className="w-3.5 h-3.5" /> : "Remove"}
              </button>
            )}
          </div>}
        </form>
      </div>
      {pickerScheduleId === schedule.id && canManageFaculty && (
        <InstructorPickerModal
          faculties={eligibleFaculties}
          selectedFacultyId={facultyAssignmentPopup.facultyId}
          preferredDepartmentId={majorTeachingDepartmentId(subject, schedule.departmentId ?? null)}
          preferredProgramId={requiredProgramId}
          conflictFor={(facultyId) => checkFacultyConflict(facultyId, schedule.id)}
          incomingUnits={incomingUnits}
          currentFacultyId={schedule.facultyId ?? null}
          courseFacultyIds={courseFacultyIds}
          onSelect={(facultyId) => {
            handlePopupFacultyChange(facultyId);
            setPickerScheduleId(null);
          }}
          onClose={closePicker}
        />
      )}
    </div>
  );
}
import LoadingSpinner from "../../../../components/ui/LoadingSpinner";
