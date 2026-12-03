import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, History } from 'lucide-react';
import Modal from '../ui/Modal';
import { ModalNotice, ModalState } from '../ui/ModalForm';
import api from '../../lib/api';
import { apiErrorMessage } from '../../lib/apiError';
import { fullSemesterLabel } from '../../lib/semesterLabel';
import Skeleton from '../ui/Skeleton';
import { useActiveSemester } from '../../hooks/useActiveSemester';

interface TeachingHistoryCourse {
  course_id: number;
  course_code: string;
  course_name: string;
  units: number;
  sections: string[];
}

interface TeachingHistorySemester {
  semester_id: number;
  academic_year: string;
  semester: string;
  is_active: boolean;
  total_units: number;
  section_count: number;
  courses: TeachingHistoryCourse[];
}

interface TeachingHistoryResponse {
  faculty_id: number;
  semesters: TeachingHistorySemester[];
}

interface TeachingHistoryModalProps {
  facultyId: number;
  facultyName: string;
  onClose: () => void;
}

const SEMESTERS_PER_PAGE = 3;
const EMPTY_SEMESTERS: TeachingHistorySemester[] = [];
const periodKey = (term: TeachingHistorySemester) => `${term.semester_id}:${term.academic_year}:${term.semester}`;

export default function TeachingHistoryModal({ facultyId, facultyName, onClose }: TeachingHistoryModalProps) {
  const { semester: activeSemester, revision } = useActiveSemester();
  const [snapshot, setSnapshot] = useState<(TeachingHistoryResponse & { revision: number }) | null>(null);
  const [failure, setFailure] = useState<{ facultyId: number; revision: number; message: string } | null>(null);
  const [anchor, setAnchor] = useState<{ facultyId: number; period: string } | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const currentHistory = snapshot?.faculty_id === facultyId ? snapshot : null;
  const semesters = currentHistory?.semesters ?? EMPTY_SEMESTERS;
  const loadError = failure?.facultyId === facultyId && failure.revision === revision ? failure.message : '';
  const isLoading = currentHistory === null && !loadError;
  const anchorIndex = anchor?.facultyId === facultyId ? semesters.findIndex(term => periodKey(term) === anchor.period) : -1;
  const pageIndex = anchorIndex < 0 ? 0 : Math.floor(anchorIndex / SEMESTERS_PER_PAGE);
  const pageCount = Math.max(1, Math.ceil(semesters.length / SEMESTERS_PER_PAGE));
  const start = pageIndex * SEMESTERS_PER_PAGE;
  const visibleSemesters = semesters.slice(start, start + SEMESTERS_PER_PAGE);
  const canPrevious = pageIndex > 0;
  const canNext = pageIndex < pageCount - 1;

  const goToPage = (index: number) => {
    const first = semesters[index * SEMESTERS_PER_PAGE];
    if (!first) return;
    setAnchor(index === 0 ? null : { facultyId, period: periodKey(first) });
    // The dialog body is the scroll container.
    bodyRef.current?.parentElement?.scrollTo?.({ top: 0 });
  };

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const { data } = await api.get<TeachingHistoryResponse>(`/faculties/${facultyId}/teaching-history`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (Number(data?.faculty_id) !== facultyId) throw new Error('Teaching history belongs to another instructor.');
        setSnapshot({ faculty_id: facultyId, semesters: data.semesters ?? [], revision });
        setFailure(null);
      } catch (err) {
        if (!controller.signal.aborted) setFailure({ facultyId, revision, message: apiErrorMessage(err, 'Failed to load teaching history.') });
      }
    };
    void load();
    return () => controller.abort();
  }, [facultyId, revision]);

  const hasHistory = semesters.length > 0;
  const isCurrent = (term: TeachingHistorySemester) => activeSemester === undefined
    ? currentHistory?.revision === revision && term.is_active
    : activeSemester !== null && term.semester_id === activeSemester.id && term.academic_year === activeSemester.academic_year && term.semester === activeSemester.semester;

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Teaching History"
      description={facultyName}
      icon={<History size={18} />}
      size="lg"
      footerClassName="!justify-between"
      footer={hasHistory ? <>
        <span className="text-xs font-semibold text-slate-500">
          Showing <span className="font-bold text-slate-700">{start + 1}-{start + visibleSemesters.length}</span> of{' '}
          <span className="font-bold text-slate-700">{semesters.length}</span> semester{semesters.length === 1 ? '' : 's'}
        </span>
        <div className="flex items-center gap-1">
          <PagerButton label="First page" onClick={() => goToPage(0)} disabled={!canPrevious}><ChevronsLeft size={15} /></PagerButton>
          <PagerButton label="Previous page" onClick={() => goToPage(pageIndex - 1)} disabled={!canPrevious}><ChevronLeft size={15} /></PagerButton>
          <span className="px-2 text-xs font-bold tabular-nums text-slate-500">{pageIndex + 1} / {pageCount}</span>
          <PagerButton label="Next page" onClick={() => goToPage(pageIndex + 1)} disabled={!canNext}><ChevronRight size={15} /></PagerButton>
          <PagerButton label="Last page" onClick={() => goToPage(pageCount - 1)} disabled={!canNext}><ChevronsRight size={15} /></PagerButton>
        </div>
      </> : undefined}
    >
        <div ref={bodyRef} className="space-y-3 px-4 py-4 sm:px-5 sm:py-5">
          {loadError && <ModalNotice tone="error" role="alert">{loadError}</ModalNotice>}
          {isLoading ? (
            [0, 1].map((key) => (
              <div key={key} className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
                <Skeleton className="h-4 w-48" />
                <Skeleton className="h-3 w-3/4" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            ))
          ) : semesters.length === 0 ? (
            !loadError && <ModalState title="No teaching history yet" icon={<History size={32} />}>
              No teaching assignments are recorded for this instructor.
            </ModalState>
          ) : (
            visibleSemesters.map((semester) => (
              <section key={periodKey(semester)} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-3 py-2">
                  <h3 className="flex items-center gap-2 text-xs font-black text-slate-900">
                    {fullSemesterLabel(semester)}
                    {isCurrent(semester) && (
                      <span className="rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">Current</span>
                    )}
                  </h3>
                  <span className="text-[11px] font-semibold text-slate-500">
                    {semester.total_units} unit{semester.total_units === 1 ? '' : 's'}
                    {' · '}
                    {semester.courses.length} course{semester.courses.length === 1 ? '' : 's'}
                    {' · '}
                    {semester.section_count} section{semester.section_count === 1 ? '' : 's'}
                  </span>
                </div>
                <ul className="divide-y divide-slate-100">
                  {semester.courses.map((course) => (
                    <li key={course.course_id} className="px-3 py-2 text-xs">
                      <div className="flex items-center gap-3">
                        <span className="w-20 shrink-0 font-black text-slate-900">{course.course_code || '—'}</span>
                        <span className="min-w-0 flex-1 truncate text-slate-600" title={course.course_name}>{course.course_name}</span>
                        <span className="shrink-0 font-semibold tabular-nums text-slate-500">
                          {course.units} unit{course.units === 1 ? '' : 's'}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5 pl-[5.75rem]">
                        {course.sections.map((section, index) => (
                          <span key={`${section}-${index}`} className="rounded-md bg-white px-2 py-0.5 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200">
                            {section}
                          </span>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
    </Modal>
  );
}

function PagerButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C9952A] disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}
