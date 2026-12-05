import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useToast } from '../../context/ToastContext';
import DataTable from '../../components/ui/DataTable';
import ConfirmModal from '../../components/ui/ConfirmModal';
import TableActionButton from '../../components/ui/TableActionButton';
import {
  Pencil,
  Trash2,
  Plus,
  Filter,
  Users,
} from 'lucide-react';
import {
  useReactTable,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  getPaginationRowModel,
} from '@tanstack/react-table';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import api from '../../lib/api';
import { apiErrorMessage, apiErrorStatus } from '../../lib/apiError';
import { getStoredUser, hasStoredCapability, officeCanManageProgram, officeManagesNoProgram, PROGRAM_HEAD_MANAGED_MESSAGE } from '../../lib/storedUser';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';
import { invalidateCacheGroups } from '../../lib/cacheGroups';
import SectionModal from './SectionModal';
import { yearLevelLabel } from '../../lib/semesterLabel';
import WorkflowGuideButton from '../../components/help/WorkflowGuideButton';
import { useWorkflowGuide } from '../../hooks/useWorkflowGuide';
import FilterBar from '../../components/ui/FilterBar';
import { isDepartmentOfficeRole } from '../../lib/roles';

interface Department {
  id: number;
  department_name: string;
  department_code: string;
}
interface Program { id: number; code: string; name: string | null; department_id: number; }

interface Semester {
  id: number;
  academic_year: string;
  semester: '1st' | '2nd' | 'summer';
  is_active: boolean;
}

interface Section {
  id: number;
  section_name: string;
  year_level: '1' | '2' | '3' | '4';
  semester: '1st' | '2nd' | 'summer';
  department_id: number;
  program_id: number | null;
  department: Department | null;
  semester_id: number;
  academic_semester: Semester | null;
  status: 'active' | 'inactive';
  createdAt?: string;
}

interface ApiSection {
  id: number;
  section_name: string;
  year_level: '1' | '2' | '3' | '4';
  semester: '1st' | '2nd' | 'summer';
  department_id: number;
  program_id: number | null;
  department?: Department | null;
  semester_id: number;
  academic_semester?: Semester | null;
  status: 'active' | 'inactive';
  created_at: string;
  updated_at: string;
}

const YEAR_LEVEL_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: '1', label: '1st Year' },
  { value: '2', label: '2nd Year' },
  { value: '3', label: '3rd Year' },
  { value: '4', label: '4th Year' },
] as const;

const mapApiSection =(s: ApiSection): Section => ({
  id: s.id,
  section_name: s.section_name,
  year_level: s.year_level,
  semester: s.semester,
  department_id: s.department_id,
  program_id: s.program_id ?? null,
  department: s.department || null,
  semester_id: s.semester_id,
  academic_semester: s.academic_semester || null,
  status: s.status || 'active',
  createdAt: s.created_at
});

export default function SecretarySections() {
  const { toast } = useToast();
  const user = getStoredUser();
  const [sections, setSections] = useState<Section[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [activeSemester, setActiveSemester] = useState<Semester | null>(null);
  const [formSemester, setFormSemester] = useState<Semester | null>(null);
  const loadRevision = useRef(0);
  const discardSectionLoad = useCallback(() => { loadRevision.current++; }, []);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const isVpaa = user?.role?.toLowerCase() === 'vpaa';
  const isDepartmentOffice = isDepartmentOfficeRole(user?.role);
  const isProgramHead = user?.role?.toLowerCase() === 'program_head';
  // The office manages only programs without a Program Head; the others' sections are view-only.
  const canManageSections = (hasStoredCapability('schedule.create') || ((isDepartmentOffice || isProgramHead) && (programs.length > 0 || user?.scheduling_ready !== false)))
    && !officeManagesNoProgram(user);

  // Programs shown in the list filter: every program in scope, including view-only ones.
  const visiblePrograms = useMemo(
    () => (isProgramHead ? programs.filter((p) => Number(p.id) === Number(user?.program_id)) : programs),
    [programs, isProgramHead, user?.program_id],
  );
  // Programs a new or edited section may belong to.
  const selectablePrograms = useMemo(
    () => visiblePrograms.filter((p) => officeCanManageProgram(p.id, user)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visiblePrograms, user?.can_edit_program_ids?.join(',')],
  );


  const [yearLevelFilter, setYearLevelFilter] = useState('all');
  const [programFilter, setProgramFilter] = useState('all');

  // Sections in scope before the year-level filter, so each year button can show its count.
  const scopedSections = useMemo(() => {
    // Sections belong to a single semester; only the active semester's sections are shown.
    if (!activeSemester) return [];
    let list = sections.filter(s => Number(s.semester_id) === Number(activeSemester.id));
    if (!isVpaa) {
      if (!user?.department_id) return [];
      list = list.filter(s => s.department_id !== null && Number(s.department_id) === Number(user.department_id));
    }

    if (isProgramHead && user?.program_id) {
      list = list.filter(s => s.program_id !== null && Number(s.program_id) === Number(user.program_id));
    }

    if (programFilter !== 'all') {
      list = list.filter(s => String(s.program_id) === programFilter);
    }

    return list;
  }, [sections, activeSemester, isVpaa, user?.department_id, user?.program_id, isProgramHead, programFilter]);

  const yearLevelCounts = useMemo(() => {
    const counts: Record<string, number> = { all: scopedSections.length, '1': 0, '2': 0, '3': 0, '4': 0 };
    scopedSections.forEach((s) => {
      const key = String(s.year_level);
      if (key in counts) counts[key] += 1;
    });
    return counts;
  }, [scopedSections]);

  const filteredSections = useMemo(
    () => (yearLevelFilter === 'all' ? scopedSections : scopedSections.filter(s => String(s.year_level) === yearLevelFilter)),
    [scopedSections, yearLevelFilter],
  );

  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState({
    pageIndex: 0,
    pageSize: 10
  });

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [sectionToDelete, setSectionToDelete] = useState<Section | null>(null);

  const fetchData = useCallback(async (verify = true) => {
    const revision = ++loadRevision.current;
    if (verify) {
      setIsLoading(true);
      setActiveSemester(null);
    }
    try {
      const [deptsRes, semester, programsRes] = await Promise.all([
        api.get<Department[]>('/departments'),
        api.get<Semester>('/semesters/active').then(({ data }) => data).catch((error: unknown) => {
          if (apiErrorStatus(error) === 404) return null;
          throw error;
        }),
        api.get<Program[]>('/programs')
      ]);
      if (revision !== loadRevision.current) return;
      const records = semester?.id
        ? (await api.get<ApiSection[]>('/sections', { params: { semester_id: semester.id } })).data
        : [];
      if (revision !== loadRevision.current) return;
      setSections(records.filter((section) => Number(section.semester_id) === Number(semester?.id)).map(mapApiSection));
      setDepartments(deptsRes.data);
      setActiveSemester(semester?.id ? semester : null);
      setPrograms(programsRes.data);
      setLoadError(false);
    } catch {
      if (revision !== loadRevision.current) return;
      setActiveSemester(null);
      setLoadError(true);
      toast.error('Error', 'Failed to load sections, departments, and semesters data.');
    } finally {
      if (revision === loadRevision.current) setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void fetchData(); }, 0);
    return () => {
      window.clearTimeout(timer);
      discardSectionLoad();
    };
  }, [discardSectionLoad, fetchData]);

  useLiveRefresh(['sections', 'departments', 'settings'], (topics) => {
    void fetchData(topics.length === 0 || topics.includes('settings'));
  }, true);

  const handleEditClick = useCallback((section: Section) => {
    setEditingId(section.id);
    setFormSemester(section.academic_semester ?? activeSemester);
    setIsEditMode(true);
    setIsModalOpen(true);
  }, [activeSemester]);

  const confirmDeleteSection = async () => {
    if (sectionToDelete !== null) {
      try {
        await api.delete(`/sections/${sectionToDelete.id}`, {
          params: { expected_active_semester_id: sectionToDelete.semester_id },
        });
        invalidateCacheGroups('sections', 'schedules', 'approvals', 'dashboards', 'assignments', 'faculty', 'rooms');
        setSections(prev => prev.filter(s => s.id !== sectionToDelete.id));
        toast.success('Deleted', 'Section deleted successfully');
      } catch (error) {
        toast.error('Delete Failed', apiErrorMessage(error, 'Failed to delete section.'));
        if (apiErrorStatus(error) === 409) void fetchData(true);
      } finally {
        setSectionToDelete(null);
      }
    }
  };

  const handleSaveSingle = async (
    secName: string,
    yrLevel: '1' | '2' | '3' | '4',
    deptId: number, programId: number
  ) => {
    if (isEditMode && editingId !== null) {
      const payload = {
        expected_active_semester_id: formSemester?.id,
        section_name: secName,
        year_level: yrLevel,
        department_id: deptId,
        program_id: programId,
      };
      const res = await api.put<ApiSection>(`/sections/${editingId}`, payload).catch((error: unknown) => {
        if (apiErrorStatus(error) === 409) void fetchData(true);
        throw error;
      });
      const updatedSection = mapApiSection(res.data);
      invalidateCacheGroups('sections', 'schedules', 'approvals', 'dashboards');
      setSections(prev => prev.map(s => s.id === editingId ? updatedSection : s));
      toast.success('Updated', 'Section updated successfully');
    }
  };

  const handleSaveBatch = async (
    batchSections: Array<{ section_name: string; year_level: '1' | '2' | '3' | '4' }>,
    deptId: number, programId: number
  ) => {
    const batchPayload = {
      expected_active_semester_id: formSemester?.id ?? null,
      sections: batchSections.map((s) => ({
        section_name: s.section_name,
        year_level: s.year_level,
        department_id: deptId,
        program_id: programId,
      })),
    };
    const res = await api.post<{ message: string; sections: ApiSection[] }>('/sections/batch', batchPayload).catch((error: unknown) => {
      if (apiErrorStatus(error) === 409) void fetchData(true);
      throw error;
    });
    const createdSections = res.data.sections.map(mapApiSection);
    invalidateCacheGroups('sections', 'schedules', 'approvals', 'dashboards');
    setSections(prev => [...createdSections, ...prev]);
    toast.success('Sections Saved', res.data.message || `${createdSections.length} sections created successfully.`);
  };

  const columns = useMemo<ColumnDef<Section>[]>(
    () => {
      const cols: ColumnDef<Section>[] = [
        {
          accessorKey: 'section_name',
          header: 'Section Name',
          cell: info => (
            <span className="bg-[#C9952A]/10 text-[#C9952A] px-2.5 py-1 rounded-full text-xs font-mono font-bold uppercase border border-[#C9952A]/20">
              {info.getValue() as string}
            </span>
          )
        },
        {
          accessorKey: 'year_level',
          header: 'Year Level',
          cell: info => <span className="font-bold text-gray-800">{yearLevelLabel(info.getValue() as string)}</span>
        }
      ];

      // Non-VPAA users only see their own department's sections, so the column would repeat one value.
      if (isVpaa) {
        cols.push({
          accessorKey: 'department',
          meta: { hideBelow: 'sm' },
          header: 'Department',
          cell: info => {
            const dept = info.getValue() as Department | null;
            return (
              <span className="text-gray-700 font-semibold text-xs">
                {dept ? `${dept.department_code} - ${dept.department_name}` : '—'}
              </span>
            );
          }
        });
      }

      if (canManageSections) {
        cols.push({
          id: 'actions',
          header: () => <div className="text-right">Actions</div>,
          enableSorting: false,
          cell: ({ row }) => !officeCanManageProgram(row.original.program_id) ? (
            <div className="flex justify-end">
              <span
                className="rounded-full bg-gray-100 px-2.5 py-1 text-[11px] font-semibold text-gray-600"
                title={PROGRAM_HEAD_MANAGED_MESSAGE}
              >
                View only
              </span>
            </div>
          ) : (
            <div className="flex justify-end gap-1.5">
              <div className="relative group/tooltip">
                <TableActionButton
                  label="Edit"
                  variant="edit"
                  onClick={() => handleEditClick(row.original)}
                >
                  <Pencil size={17} />
                </TableActionButton>
                <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 px-2 py-1 text-[10px] font-bold text-white bg-gray-900 rounded opacity-0 group-hover/tooltip:opacity-100 transition-opacity pointer-events-none z-10 shadow-md whitespace-nowrap">
                  Edit
                </span>
              </div>
              <div className="relative group/tooltip">
                <TableActionButton
                  label="Delete"
                  variant="delete"
                  onClick={() => setSectionToDelete(row.original)}
                >
                  <Trash2 size={17} />
                </TableActionButton>
                <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 px-2 py-1 text-[10px] font-bold text-white bg-gray-900 rounded opacity-0 group-hover/tooltip:opacity-100 transition-opacity pointer-events-none z-10 shadow-md whitespace-nowrap">
                  Delete
                </span>
              </div>
            </div>
          )
        });
      }

      return cols;
    },
    [canManageSections, handleEditClick, isVpaa]
  );

  const table = useReactTable<Section>({
    data: filteredSections,
    columns,
    state: {
      sorting,
      pagination
    },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    autoResetPageIndex: false,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel()
  });

  useWorkflowGuide({
    id: 'sections', isReady: !isLoading, mission: 'Manage Sections',
    variant: isModalOpen ? (isEditMode ? 'edit' : 'create') : loadError ? 'unavailable' : canManageSections ? 'manage' : 'browse',
    steps: () => {
      const formSteps = [
        ...(isVpaa ? [{ id: 'department', element: '#section-department-select', title: 'Choose the department', description: 'Select the department first. The program choices depend on this department.' }] : []),
        { id: 'program', element: '#section-program-select', title: 'Choose the program', description: 'A program is required for each section. If there are no choices, the department must have a program before sections can be saved.' },
        ...(isModalOpen && isEditMode ? [
          { id: 'name', element: '#section-edit-name', title: 'Use the official section name', description: 'Enter a section code such as BSIT 1A. Names must be unique within the department and semester.' },
          { id: 'year', element: '#section-edit-year', title: 'Check the year level', description: 'Choose the section’s actual year level.' },
        ] : [
          { id: 'name', element: '#section-base-name', title: 'Enter the program name', description: 'Type the program name only, such as BSIT. It is pre-filled from the selected program. The year number and letters are added automatically (BSIT 3A, BSIT 3B…). You can review these fields without saving anything.' },
          { id: 'quantity', element: '#section-quantity', title: 'Choose how many sections', description: 'Enter the count for this year level. You can save up to 50 sections across all year levels at a time.' },
          { id: 'year', element: '#section-year-level', title: 'Choose the year level', description: 'The year number is used in each name. Use Add year level to enter a separate count for another year. If BSIT 3A and 3B already exist, 3rd Year starts at BSIT 3C.' },
          { id: 'preview', element: '#section-preview', title: 'Review the preview', description: 'The preview lists every section that will be created and updates as you type. Names already taken in this department and semester are flagged.' },
        ]),
        { id: 'save', element: '#section-save', title: 'Save when the form is ready', description: 'Save creates all previewed sections together, or none if any name is rejected. It may report duplicate names or other errors. Finishing help does not save; Cancel closes the form without saving.' },
      ];
      if (isModalOpen) return formSteps;
      if (loadError) return [{ id: 'unavailable', element: '#sections-table', title: 'Sections could not be refreshed', description: 'Section, program or semester information may be missing or outdated. Reload the page to retry before creating or editing sections.' }];
      return [
        { id: 'browse', element: '#sections-year-tabs', title: 'Browse by year level', description: 'Each button shows its section count. The table follows the selected year and program filters; clear them if you cannot find a section.' },
        ...(!canManageSections ? [{ id: 'read-only', element: '#sections-table', title: 'Review the sections', description: 'Review section names, programs and year levels. Your current access does not include creating or changing sections.' }] : !activeSemester?.is_active || selectablePrograms.length === 0 ? [{ id: 'prerequisites', element: '#sections-toolbar', title: 'Section setup is required', description: !activeSemester?.is_active ? 'An active semester is required before creating sections. Ask an administrator to activate the semester, then reload this page.' : 'Your department needs a program before sections can be created. Complete program setup, then reload this page.' }] : [
          { id: 'open-form', element: '#sections-add-button', action: 'click' as const, isSatisfied: () => document.querySelector('#section-form') !== null, taskHint: 'Open Add Section to review the form.', title: 'Review the creation form', description: 'Open Add Section to see the required fields. Opening the form does not create a section.' },
          ...formSteps,
        ]),
      ];
    },
  });

  return (
    <div>
      <FilterBar id="sections-toolbar" className="mb-6">
        <div id="sections-year-tabs" role="group" aria-label="Filter by year level" className="flex flex-wrap items-center gap-2">
          {YEAR_LEVEL_OPTIONS.map(({ value, label }) => {
            const isActive = yearLevelFilter === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={isActive}
                onClick={() => {
                  setYearLevelFilter(value);
                  setPagination((p) => ({ ...p, pageIndex: 0 }));
                }}
                className={`selection-indicator flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                  isActive
                    ? 'shadow-sm'
                    : 'bg-white border-gray-300 text-gray-700 hover:border-gray-400 hover:bg-gray-50'
                }`}
              >
                <span>{label}</span>
                <span
                  className="selection-indicator-count min-w-[1.375rem] px-1.5 py-0.5 rounded-full text-[10px] leading-none text-center tabular-nums"
                >
                  {yearLevelCounts[value] ?? 0}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {visiblePrograms.length > 1 && (
            <div className="flex items-center gap-1.5">
              <Filter size={13} className="text-gray-400" />
              <select
                value={programFilter}
                onChange={(e) => setProgramFilter(e.target.value)}
                title="Filter by Program"
                className="px-3 py-2.5 border border-gray-300 rounded-xl outline-none text-xs bg-white text-gray-800 font-sans font-bold focus:ring-1 focus:ring-[#5A1220] focus:border-[#5A1220] cursor-pointer hover:border-gray-400 transition-colors"
              >
                <option value="all">All Programs</option>
                {visiblePrograms.map((p) => (
                  <option key={p.id} value={String(p.id)}>{p.code}</option>
                ))}
              </select>
            </div>
          )}

          {canManageSections && activeSemester && !loadError && (
            <button
              id="sections-add-button"
              type="button"
              onClick={() => {
                setIsEditMode(false);
                setEditingId(null);
                setFormSemester(activeSemester);
                setIsModalOpen(true);
              }}
              className="bg-[#5A1220] text-white px-5 py-2.5 rounded-xl hover:bg-[#410b15] hover:scale-[1.02] transition-all duration-200 flex items-center justify-center gap-1.5 font-bold text-xs shadow-md cursor-pointer ml-auto sm:ml-0 whitespace-nowrap"
            >
              <Plus size={15} />
              <span>Add Section</span>
            </button>
          )}
        </div>
      </FilterBar>

      <WorkflowGuideButton guideId="sections" />
      {!isLoading && !loadError && !activeSemester && (
        <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Sections are available after an academic semester is activated.</p>
      )}
      <div id="sections-table" className="font-sans">
        <DataTable
          table={table}
          isLoading={isLoading}
          totalLabel="sections"
          ariaLabel="Sections"
          emptyTitle={activeSemester ? 'No sections found.' : 'Sections unavailable'}
          emptyDescription={activeSemester ? (canManageSections ? 'Try another year level or add a new section.' : 'Try another year level.') : undefined}
          emptyState={
            !isLoading && activeSemester && scopedSections.length === 0 ? (
              <div className="py-12 text-center flex flex-col items-center justify-center">
                <Users className="w-12 h-12 text-gray-300 mb-3" />
                <h3 className="text-base font-bold text-gray-800">No sections added yet</h3>
                <p className="text-xs text-gray-500 max-w-sm mt-1">
                  {canManageSections
                    ? "Get started by adding your department's first section to begin scheduling."
                    : 'Your department has not added any sections yet.'}
                </p>
              </div>
            ) : undefined
          }
          cellClassName={(columnId) => (['section_name', 'actions'].includes(columnId) ? 'whitespace-nowrap' : '')}
        />
      </div>

      <SectionModal
        isOpen={isModalOpen}
        isEditMode={isEditMode}
        editingSection={sections.find((s) => s.id === editingId)}
        activeSemester={formSemester}
        departments={departments}
        programs={selectablePrograms}
        userDepartmentId={user?.department_id}
        isVpaa={isVpaa}
        onClose={() => setIsModalOpen(false)}
        onSaveSingle={handleSaveSingle}
        onSaveBatch={handleSaveBatch}
        existingSections={sections}
      />

      <ConfirmModal
        isOpen={sectionToDelete !== null}
        eyebrow="Delete Record"
        title="Delete Section"
        message="Permanently delete this section and all its scheduled classes? This action cannot be undone."
        confirmLabel="Delete"
        variant="danger"
        onCancel={() => setSectionToDelete(null)}
        onConfirm={confirmDeleteSection}
      />
    </div>
  );
}
