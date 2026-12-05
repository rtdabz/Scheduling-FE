import React, { useState } from 'react';
import Modal from '../../components/ui/Modal';
import { ModalButton } from '../../components/ui/ModalForm';
import TableActionButton from '../../components/ui/TableActionButton';
import { modalControl, modalError, modalLabel } from '../../components/ui/modalStyles';
import { Layers, Eye, Plus, X } from 'lucide-react';
import { fullSemesterLabel } from '../../lib/semesterLabel';
import { useToast } from '../../context/ToastContext';
import { apiErrorMessage, apiFieldErrors } from '../../lib/apiError';
import { generateSectionNames, indexToSuffix, normalizeSectionName } from '../../lib/sectionNaming';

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
}

type YearLevel = '1' | '2' | '3' | '4';
type YearGroup = { id: number; yearLevel: YearLevel; quantity: string };

interface SectionModalProps {
  isOpen: boolean;
  isEditMode: boolean;
  editingSection?: Section | null;
  activeSemester: Semester | null;
  departments: Department[];
  programs: Program[];
  userDepartmentId?: number | null;
  isVpaa: boolean;
  onClose: () => void;
  onSaveSingle: (sectionName: string, yearLevel: YearLevel, departmentId: number, programId: number) => Promise<void>;
  onSaveBatch: (sections: Array<{ section_name: string; year_level: YearLevel }>, departmentId: number, programId: number) => Promise<void>;
  existingSections?: Array<{ id: number; section_name: string; department_id: number | null; semester_id: number }>;
}

const YEAR_OPTIONS: Array<{ value: YearLevel; label: string }> = [
  { value: '1', label: '1st Year' },
  { value: '2', label: '2nd Year' },
  { value: '3', label: '3rd Year' },
  { value: '4', label: '4th Year' },
];
const FIRST_YEAR_GROUP: YearGroup = { id: 1, yearLevel: '1', quantity: '1' };

/** Mirrors the backend batch limit (BatchStoreSectionsRequest: sections max:50). */
const MAX_SECTIONS_PER_BATCH = 50;

const LABEL = modalLabel;

export default function SectionModal({
  isOpen,
  isEditMode,
  editingSection,
  activeSemester,
  departments,
  programs,
  userDepartmentId,
  isVpaa,
  onClose,
  onSaveSingle,
  onSaveBatch,
  existingSections = [],
}: SectionModalProps) {
  const { toast } = useToast();
  const [sectionName, setSectionName] = useState('');
  const [yearLevel, setYearLevel] = useState<YearLevel>('1');
  const [departmentId, setDepartmentId] = useState('');
  const [programId, setProgramId] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [baseName, setBaseName] = useState('');
  // Until the user types, the program name follows the selected program's code.
  const [nameEdited, setNameEdited] = useState(false);
  const [yearGroups, setYearGroups] = useState<YearGroup[]>([FIRST_YEAR_GROUP]);
  const [submitted, setSubmitted] = useState(false);
  // Names the server reported as taken that our (possibly stale) list didn't know about.
  const [serverTaken, setServerTaken] = useState<string[]>([]);
  const [nameError, setNameError] = useState('');
  const [departmentError, setDepartmentError] = useState('');
  const [programError, setProgramError] = useState('');

  const source = { isOpen, isEditMode, editingSection, isVpaa, userDepartmentId };
  const [formSource, setFormSource] = useState<typeof source | null>(null);
  if (formSource?.isOpen !== isOpen || formSource.isEditMode !== isEditMode
    || formSource.editingSection !== editingSection || formSource.isVpaa !== isVpaa || formSource.userDepartmentId !== userDepartmentId) {
    setFormSource(source);
    if (isOpen) {
      if (isEditMode && editingSection) {
        setSectionName(editingSection.section_name);
        setYearLevel(editingSection.year_level);
        setDepartmentId(editingSection.department_id ? editingSection.department_id.toString() : '');
        setProgramId(editingSection.program_id ? editingSection.program_id.toString() : '');
      } else {
        setSectionName('');
        setYearLevel('1');
        setDepartmentId(isVpaa ? '' : (userDepartmentId?.toString() || ''));
        setProgramId('');
        setBaseName('');
        setNameEdited(false);
        setYearGroups([FIRST_YEAR_GROUP]);
      }
      setSubmitted(false);
      setServerTaken([]);
      setNameError('');
      setDepartmentError('');
      setProgramError('');
      setIsSubmitting(false);
    }
  }

  if (!isOpen) return null;

  const effectiveDepartmentId = isVpaa ? departmentId : (userDepartmentId?.toString() || '');

  const targetSemesterId = isEditMode ? editingSection?.semester_id : activeSemester?.id;
  const takenNames = new Set(
    existingSections
      .filter((section) => String(section.department_id) === effectiveDepartmentId
        && Number(section.semester_id) === Number(targetSemesterId)
        && section.id !== editingSection?.id)
      .map((section) => normalizeSectionName(section.section_name))
      .concat(isEditMode ? [] : serverTaken),
  );
  const takenMessage = (name: string) => `${normalizeSectionName(name)} already exists in this department for this semester.`;

  const liveNameError = isEditMode && sectionName.trim() && takenNames.has(normalizeSectionName(sectionName))
    ? takenMessage(sectionName)
    : '';

  const departmentPrograms = programs.filter((program) => String(program.department_id) === effectiveDepartmentId);
  // One program in the department → it is the only valid choice, so select it automatically.
  // Several programs → the user must pick one explicitly.
  const singleProgram = departmentPrograms.length === 1 ? departmentPrograms[0] : null;
  const effectiveProgramId = singleProgram ? String(singleProgram.id) : programId;
  const selectedProgram = departmentPrograms.find((program) => String(program.id) === effectiveProgramId);
  const programNameValue = nameEdited ? baseName : (selectedProgram?.code ?? '').toUpperCase();

  const yearsInUse = new Set(yearGroups.map((group) => group.yearLevel));
  const yearRows = yearGroups.map((group) => {
    const quantity = group.quantity.trim();
    const count = /^\d+$/.test(quantity) ? Number(quantity) : NaN;
    const quantityError = quantity === ''
      ? (submitted ? 'Enter how many sections to add' : '')
      : !Number.isInteger(count) || count < 1
        ? 'Enter a whole number of 1 or more'
        : count > MAX_SECTIONS_PER_BATCH
          ? `You can add up to ${MAX_SECTIONS_PER_BATCH} sections at a time`
          : '';
    return { ...group, quantityError, count: quantity && !quantityError ? count : 0 };
  });
  const totalRequested = yearRows.reduce((total, group) => total + group.count, 0);
  const limitExceeded = totalRequested > MAX_SECTIONS_PER_BATCH;
  const hasInvalidQuantity = yearRows.some((group) => group.count === 0);

  // Each year has its own sequence of suffixes in the selected department and semester.
  const programName = normalizeSectionName(programNameValue);
  const previewGroups = yearRows.map((group) => ({
    ...group,
    yearLabel: YEAR_OPTIONS.find((option) => option.value === group.yearLevel)?.label,
    ...generateSectionNames(programName ? `${programName} ${group.yearLevel}` : '', limitExceeded ? 0 : group.count, takenNames),
  }));
  const sectionsToCreate = previewGroups.flatMap((group) => group.names.map((name) => ({ section_name: name, year_level: group.yearLevel })));
  const conflictingNames = sectionsToCreate.filter(({ section_name }) => takenNames.has(section_name));
  const conflictCount = isEditMode ? (liveNameError ? 1 : 0) : conflictingNames.length;
  const generatedCount = sectionsToCreate.length;
  const canSaveBatch = generatedCount > 0 && !hasInvalidQuantity && !limitExceeded;
  // e.g. "BSIT 3" or "BSIT 3A" — the year and letter are added automatically, so flag them.
  const programNameHasYear = /\s\d+[A-Z]*$/.test(programName);
  const baseNameError = submitted && !programName ? 'Program name is required' : '';

  const ownDepartment = departments.find((d) => d.id === userDepartmentId);
  const semesterText = activeSemester ? fullSemesterLabel(activeSemester) : 'No active semester';

  const updateYearGroup = (id: number, patch: Partial<Omit<YearGroup, 'id'>>) => {
    setYearGroups((current) => {
      if (patch.yearLevel && current.some((group) => group.id !== id && group.yearLevel === patch.yearLevel)) return current;
      return current.map((group) => group.id === id ? { ...group, ...patch } : group);
    });
  };

  const addYearGroup = () => setYearGroups((current) => {
    const availableYear = YEAR_OPTIONS.find(({ value }) => current.every((group) => group.yearLevel !== value));
    if (!availableYear) return current;
    const id = Math.max(...current.map((group) => group.id)) + 1;
    return [...current, { id, yearLevel: availableYear.value, quantity: '1' }];
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || conflictCount > 0) return;

    let hasError = false;
    if (!effectiveDepartmentId) {
      setDepartmentError('Department is required');
      hasError = true;
    } else {
      setDepartmentError('');
    }
    if (!selectedProgram) {
      setProgramError('Select a program before adding sections');
      hasError = true;
    } else {
      setProgramError('');
    }

    if (isEditMode) {
      const trimmedName = sectionName.trim();
      if (!trimmedName) {
        setNameError('Section name is required');
        hasError = true;
      } else {
        setNameError('');
      }
      if (hasError) return;

      setIsSubmitting(true);
      try {
        await onSaveSingle(trimmedName, yearLevel, Number(effectiveDepartmentId), Number(effectiveProgramId));
        onClose();
      } catch (error) {
        const fieldError = apiFieldErrors(error).section_name;
        if (fieldError) setNameError(fieldError);
        else toast.error('Section not saved', apiErrorMessage(error, 'Failed to save the section.'));
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    setSubmitted(true);
    if (hasError || !canSaveBatch) return;

    setIsSubmitting(true);
    try {
      // The batch endpoint validates everything first and inserts inside one transaction,
      // so either every section is created or none are.
      await onSaveBatch(
        sectionsToCreate,
        Number(effectiveDepartmentId),
        Number(effectiveProgramId),
      );
      onClose();
    } catch (error) {
      const fieldErrors = apiFieldErrors(error);
      const conflicts = sectionsToCreate.flatMap(({ section_name }, index) => fieldErrors[`sections.${index}.section_name`] ? [section_name] : []);
      if (conflicts.length > 0) {
        // Another user likely added sections since this page loaded; skip past them in the preview.
        setServerTaken((prev) => [...new Set([...prev, ...conflicts])]);
        toast.error('Sections not saved', `${conflicts.join(', ')} already exist${conflicts.length === 1 ? 's' : ''}. No sections were created — the preview has been updated, review it and save again.`);
      } else {
        toast.error('Sections not saved', apiErrorMessage(error, 'Failed to save the sections. No sections were created.'));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={isEditMode ? 'Edit Section' : 'Add Sections'}
      description={`${semesterText}${!isVpaa && ownDepartment ? ` · ${ownDepartment.department_code}` : ''}`}
      icon={<Layers size={18} />}
      size="form"
      closeLabel="Close"
      closeOnOverlayClick={false}
      busy={isSubmitting}
      bodyClassName="flex flex-col"
    >
        <form id="section-form" onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5 sm:py-5">
            <div className={`grid gap-4 ${isVpaa ? 'sm:grid-cols-2' : ''}`}>
              {isVpaa && (
                <div>
                  <label htmlFor="section-department-select" className={LABEL}>
                    Department <span className="text-red-500">*</span>
                  </label>
                  <select
                    id="section-department-select"
                    value={departmentId}
                    disabled={isSubmitting}
                    onChange={(e) => {
                      setDepartmentId(e.target.value);
                      setProgramId('');
                      setDepartmentError('');
                      setServerTaken([]);
                    }}
                    className={`${modalControl(!!departmentError)}`}
                  >
                    <option value="">Select department</option>
                    {departments.map((dept) => (
                      <option key={dept.id} value={dept.id.toString()}>
                        {dept.department_code} - {dept.department_name}
                      </option>
                    ))}
                  </select>
                  {departmentError && <p className={modalError}>{departmentError}</p>}
                </div>
              )}

              <div>
                <label htmlFor="section-program-select" className={LABEL}>
                  Program <span className="text-red-500">*</span>
                </label>
                <select
                  id="section-program-select"
                  value={effectiveProgramId}
                  onChange={(e) => {
                    setProgramId(e.target.value);
                    setProgramError('');
                  }}
                  disabled={isSubmitting || !effectiveDepartmentId || Boolean(singleProgram)}
                  className={`${modalControl(!!programError)}`}
                >
                  <option value="">{effectiveDepartmentId ? 'Select program' : 'Select a department first'}</option>
                  {departmentPrograms.map((program) => (
                    <option key={program.id} value={program.id}>
                      {program.code}{program.name ? ` - ${program.name}` : ''}
                    </option>
                  ))}
                </select>
                {programError ? (
                  <p className={modalError}>{programError}</p>
                ) : (
                  effectiveDepartmentId && (departmentPrograms.length === 0 ? (
                    <p className="mt-1 text-xs font-medium text-amber-700">This department has no programs yet.</p>
                  ) : singleProgram ? (
                    <p className="mt-1 text-xs text-slate-500">Selected automatically. This is the only program available.</p>
                  ) : null)
                )}
              </div>
            </div>

            {isEditMode ? (
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
                <div>
                  <label htmlFor="section-edit-name" className={LABEL}>
                    Section name <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="section-edit-name"
                    type="text"
                    disabled={isSubmitting}
                    value={sectionName}
                    onChange={(e) => {
                      setSectionName(e.target.value.toUpperCase());
                      setNameError('');
                    }}
                    placeholder="e.g. BSIT 4A"
                    className={`${modalControl(!!(nameError || liveNameError))}`}
                  />
                  {(nameError || liveNameError) && <p className={modalError} role="alert">{nameError || liveNameError}</p>}
                </div>
                <div>
                  <label htmlFor="section-edit-year" className={LABEL}>
                    Year level <span className="text-red-500">*</span>
                  </label>
                  <select
                    id="section-edit-year"
                    value={yearLevel}
                    disabled={isSubmitting}
                    onChange={(e) => setYearLevel(e.target.value as YearLevel)}
                    className={`${modalControl()}`}
                  >
                    {YEAR_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
              </div>
            ) : (
              <>
                <div className="space-y-3">
                  {previewGroups.map((group, index) => {
                    const first = index === 0;
                    const suffix = first ? '' : `-${group.id}`;
                    const programNameId = `section-base-name${suffix}`;
                    const quantityId = `section-quantity${suffix}`;
                    const yearId = `section-year-level${suffix}`;
                    return (
                      <fieldset
                        key={group.id}
                        aria-label={`Sections for ${group.yearLabel}`}
                        disabled={isSubmitting}
                        className={`grid min-w-0 gap-x-4 gap-y-2 sm:grid-cols-[minmax(0,1fr)_8.5rem_10rem] ${first ? '' : 'border-t border-slate-200 pt-3'}`}
                      >
                        <div className="min-w-0">
                          <label htmlFor={programNameId} className={LABEL}>
                            Program name {first && <span className="text-red-500">*</span>}
                          </label>
                          <input
                            id={programNameId}
                            type="text"
                            value={programNameValue}
                            readOnly={!first}
                            maxLength={240}
                            autoComplete="off"
                            onChange={first ? (e) => {
                              setBaseName(e.target.value.toUpperCase());
                              setNameEdited(true);
                            } : undefined}
                            placeholder="e.g. BSIT"
                            aria-invalid={first && Boolean(baseNameError)}
                            aria-describedby={first ? 'section-base-name-hint' : undefined}
                            className={`${modalControl(first && !!baseNameError)} ${first ? '' : 'read-only:bg-slate-100'}`}
                          />
                          {first && (baseNameError ? (
                            <p id="section-base-name-hint" className={modalError} role="alert">{baseNameError}</p>
                          ) : programNameHasYear ? (
                            <p id="section-base-name-hint" className="mt-1 text-xs font-medium text-amber-700">
                              Enter the program name only (e.g. BSIT). The year number and letter are added from the Year Level.
                            </p>
                          ) : (
                            <p id="section-base-name-hint" className="mt-1 text-xs text-slate-500">The year number and letters A, B, C… are added for you.</p>
                          ))}
                        </div>

                        <div>
                          <label htmlFor={quantityId} className={LABEL}>
                            How many <span className="text-red-500">*</span>
                          </label>
                          <input
                            id={quantityId}
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={MAX_SECTIONS_PER_BATCH}
                            step={1}
                            value={group.quantity}
                            onChange={(e) => updateYearGroup(group.id, { quantity: e.target.value })}
                            aria-invalid={Boolean(group.quantityError)}
                            aria-describedby={group.quantityError ? `${quantityId}-error` : undefined}
                            className={`${modalControl(!!group.quantityError)} tabular-nums`}
                          />
                          {group.quantityError && <p id={`${quantityId}-error`} className={modalError} role="alert">{group.quantityError}</p>}
                        </div>

                        <div>
                          <label htmlFor={yearId} className={LABEL}>
                            Year level <span className="text-red-500">*</span>
                          </label>
                          <div className="flex items-center gap-2">
                            <select
                              id={yearId}
                              value={group.yearLevel}
                              onChange={(e) => updateYearGroup(group.id, { yearLevel: e.target.value as YearLevel })}
                              className={`${modalControl()} min-w-0 flex-1`}
                            >
                              {YEAR_OPTIONS.map((option) => (
                                <option key={option.value} value={option.value} disabled={option.value !== group.yearLevel && yearsInUse.has(option.value)}>
                                  {option.label}
                                </option>
                              ))}
                            </select>
                            {!first && (
                              <TableActionButton label={`Remove ${group.yearLabel}`} variant="remove" onClick={() => setYearGroups((current) => current.filter((row) => row.id !== group.id))}>
                                <X size={15} aria-hidden="true" />
                              </TableActionButton>
                            )}
                          </div>
                        </div>
                      </fieldset>
                    );
                  })}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ModalButton id="section-add-year" onClick={addYearGroup} disabled={isSubmitting || yearsInUse.size === YEAR_OPTIONS.length}>
                      <Plus size={15} aria-hidden="true" /> Add year level
                    </ModalButton>
                    {limitExceeded && <p className={modalError} role="alert">Add up to {MAX_SECTIONS_PER_BATCH} sections across all year levels. You entered {totalRequested}.</p>}
                  </div>
                </div>

                <section
                  id="section-preview"
                  aria-label="Sections to be created"
                  aria-live="polite"
                  className="overflow-hidden rounded-xl border border-slate-200 bg-white"
                >
                  <header className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-3 py-2">
                    <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      <Eye size={13} />
                      Preview
                    </span>
                    {generatedCount > 0 && (
                      <span className="text-xs text-slate-500">
                        <span className="font-bold text-slate-800 tabular-nums">{generatedCount}</span>
                        {` section${generatedCount === 1 ? '' : 's'}`}
                        {previewGroups.length === 1 && ` · ${previewGroups[0].yearLabel}`}
                      </span>
                    )}
                  </header>

                  {generatedCount === 0 ? (
                    <p className="px-3 py-6 text-center text-xs text-slate-500">
                      {limitExceeded ? 'Reduce the total to see the sections here.' : 'Enter a program name and how many to add to see the sections here.'}
                    </p>
                  ) : (
                    <div className="max-h-[min(14rem,32dvh)] space-y-3 overflow-y-auto px-3 py-3 [scrollbar-color:rgb(203_213_225)_transparent] [scrollbar-width:thin]">
                      {previewGroups.filter((group) => group.names.length > 0).map((group) => (
                        <div key={group.id}>
                          {previewGroups.length > 1 && <p className="mb-1.5 text-xs font-semibold text-slate-700">{group.yearLabel}</p>}
                          {group.lastExistingSuffix && (
                            <p className="mb-2.5 text-xs text-slate-600">
                              <span className="font-semibold">{group.base}{group.lastExistingSuffix}</span> already exists, so naming continues from{' '}
                              <span className="font-semibold">{indexToSuffix(group.startIndex)}</span>.
                            </p>
                          )}
                          <ul className="flex flex-wrap gap-2">
                            {group.names.map((name) => {
                              const hasError = takenNames.has(name);
                              return (
                                <li
                                  key={name}
                                  title={hasError ? takenMessage(name) : undefined}
                                  className={`rounded-full border px-2.5 py-1 font-mono text-xs font-bold uppercase ${
                                    hasError
                                      ? 'border-red-300 bg-red-50 text-red-700 line-through'
                                      : 'border-[#C9952A]/20 bg-[#C9952A]/10 text-[#C9952A]'
                                  }`}
                                >
                                  {name}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      ))}
                      {conflictingNames.length > 0 && <p className={modalError} role="alert">{takenMessage(conflictingNames[0].section_name)}</p>}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>

          <footer className="flex shrink-0 flex-col-reverse gap-3 border-t border-black/5 bg-[#F7F4F0] px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:py-4">
            <p className={`text-xs ${conflictCount ? 'font-semibold text-red-600' : 'text-slate-500'}`}>
              {conflictCount
                ? isEditMode
                  ? 'Rename the highlighted section to continue.'
                  : `${conflictCount === 1 ? '1 name is' : `${conflictCount} names are`} already taken. Change the section name to continue.`
                : isEditMode
                  ? 'Changes apply to this section only.'
                  : generatedCount > 0
                    ? `${generatedCount} section${generatedCount === 1 ? '' : 's'} will be created as active.`
                    : 'Sections are created as active.'}
            </p>
            <div className="flex justify-end gap-2.5">
              <ModalButton onClick={onClose} disabled={isSubmitting}>Cancel</ModalButton>
              <ModalButton
                id="section-save"
                type="submit"
                variant="primary"
                loading={isSubmitting}
                disabled={conflictCount > 0 || (!isEditMode && (limitExceeded || (submitted && !canSaveBatch)))}
              >
                {isEditMode
                  ? 'Save changes'
                  : generatedCount <= 1
                    ? 'Save section'
                    : `Save ${generatedCount} sections`}
              </ModalButton>
            </div>
          </footer>
        </form>
    </Modal>
  );
}
