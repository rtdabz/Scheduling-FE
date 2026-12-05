import { useLayoutEffect, useRef, useState } from 'react';
import api from '../../../lib/api';
import { useToast } from '../../../context/ToastContext';
import { openPdfPreview } from '../../../lib/pdfPreview';
import { buildSchedulesPdf, getSchedulePdfFilename, type SchedulePdfInput } from '../../ClassSchedules/SchedulerPanel/schedulePdf';
import { mapInitialData, type InitialDataResponse } from '../../ClassSchedules/SchedulerPanel/hooks/initialDataMapper';
import { filterVpaaApprovedSchedules } from './ganttLayout';
import type { ApiSectionRecord } from '../../ClassSchedules/SchedulerPanel/types';
import { fetchPublishedCalendar, type PublishedCalendarMeeting } from './publishedCalendar';

function sectionsFromMeetings(meetings: PublishedCalendarMeeting[], semester: NonNullable<InitialDataResponse['active_semester']>): ApiSectionRecord[] {
  const sections = new Map<number, ApiSectionRecord>();
  for (const meeting of meetings) {
    if (sections.has(meeting.section_id)) continue;
    sections.set(meeting.section_id, {
      ...meeting.section,
      id: meeting.section_id,
      section_name: meeting.section?.section_name || `Section ${meeting.section_id}`,
      year_level: meeting.section?.year_level ?? 1,
      semester_id: semester.id,
      semester: meeting.section?.semester ?? semester.semester,
      department_id: meeting.department_id,
    });
  }
  return [...sections.values()];
}

export function useCalendarPrint({ isVpaa, departmentId, semesterId }: {
  isVpaa: boolean;
  departmentId: string | number | null;
  semesterId: number | null;
}) {
  const { toast } = useToast();
  const [isPrinting, setIsPrinting] = useState(false);
  const scope = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const request = new AbortController();
    scope.current = request;
    return () => { request.abort(); scope.current = null; };
  }, [departmentId, semesterId]);

  // Prints the official class-schedule document (the same one approvals, history and reports print),
  // scoped to the department filter. "All departments" prints each department as its own document
  // (letterhead, tables and signatories), every one starting on a new page.
  const printSchedule = async () => {
    if (isPrinting || semesterId === null || scope.current === null) return;
    if (!isVpaa && departmentId === null) {
      toast.warning('Nothing to Print', 'Your account has no assigned department.');
      return;
    }
    setIsPrinting(true);
    const printScope = scope.current;
    const preview = openPdfPreview();
    try {
      const { data: initial } = await api.get<InitialDataResponse>('/initial-data', {
        params: isVpaa ? { include: 'departments,users' } : { view: 'published', schedule_limit: 2000 },
      });
      if (scope.current !== printScope) {
        preview.close();
        return;
      }
      if (!initial.active_semester || Number(initial.active_semester.id) !== semesterId) {
        preview.close();
        toast.warning('Semester Changed', 'Refresh the calendar and review the current semester before printing.');
        return;
      }
      const currentMeetings = isVpaa ? await fetchPublishedCalendar(semesterId, String(departmentId ?? 'all'), printScope.signal) : null;
      if (printScope.signal.aborted) {
        preview.close();
        return;
      }
      const source = mapInitialData(currentMeetings ? {
        ...initial,
        schedules: currentMeetings,
        sections: sectionsFromMeetings(currentMeetings, initial.active_semester),
        rooms: [],
        faculties: [],
      } : initial, { isVpaa, userDepartmentId: isVpaa ? null : Number(departmentId) });
      const allDepartments = isVpaa && departmentId === 'all';
      const sections = allDepartments
        ? source.sections
        : source.sections.filter((section) => String(section.departmentId) === String(departmentId));
      const sectionIds = new Set(sections.map((section) => section.id));
      const allSchedules = filterVpaaApprovedSchedules(source.schedules).filter((schedule) => (
        sectionIds.has(schedule.sectionId) && (isVpaa || String(schedule.departmentId) === String(departmentId))
      ));
      if (allSchedules.length === 0) {
        preview.close();
        toast.warning('Nothing to Print', 'No class schedules in this scope yet.');
        return;
      }
      const scheduledSectionIds = new Set(allSchedules.map((schedule) => schedule.sectionId));
      const printedSections = sections.filter((section) => scheduledSectionIds.has(section.id));
      const departmentIds = [...new Set(printedSections.map((section) => Number(section.departmentId)))];
      const departmentLabel = (id: number) => {
        const department = source.departments.find((entry) => Number(entry.id) === id);
        return department?.department_name ?? department?.department_code ?? '';
      };
      departmentIds.sort((left, right) => departmentLabel(left).localeCompare(departmentLabel(right)));
      const inputFor = (departmentSections: typeof printedSections): SchedulePdfInput => {
        const ids = new Set(departmentSections.map((section) => section.id));
        return {
          sections: departmentSections,
          allSchedules: allSchedules.filter((schedule) => ids.has(schedule.sectionId)),
          selectedSectionId: departmentSections[0]?.id ?? '',
          departments: source.departments,
          users: source.users,
          activeSemester: source.activeSemester,
        };
      };
      const inputs = departmentIds.map((id) => inputFor(printedSections.filter((section) => Number(section.departmentId) === id)));
      const filename = getSchedulePdfFilename({ ...inputFor(printedSections), printAllSections: allDepartments });
      const pdf = await buildSchedulesPdf(inputs);
      if (scope.current === printScope) await preview.show(pdf, filename);
      else preview.close();
    } catch (err) {
      preview.close();
      if (printScope.signal.aborted) return;
      console.error('Error printing class schedule:', err);
      toast.error('Print Failed', 'Could not generate the class schedule PDF.');
    } finally {
      setIsPrinting(false);
    }
  };

  return { isPrinting, printSchedule };
}
