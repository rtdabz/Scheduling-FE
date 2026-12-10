import { buttonClass } from '../../components/ui/buttonStyles';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useBeforeUnload, useBlocker, useNavigate } from 'react-router-dom';
import { AlertOctagon, AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, Clock3, FileSpreadsheet, FileText, List, Loader2, ListChecks, Settings2, ShieldCheck } from 'lucide-react';
import api from '../../lib/api';
import { apiErrorMessage, apiErrorStatus } from '../../lib/apiError';
import { invalidateCacheGroups } from '../../lib/cacheGroups';
import { programLabel } from '../../lib/programLabel';
import { isDepartmentOfficeUser, officeCanManageProgram, officeManagesNoProgram, PROGRAM_HEAD_MANAGED_MESSAGE } from '../../lib/storedUser';
import LoadErrorBanner from '../../components/ui/LoadErrorBanner';
import LockedModuleView from '../../components/ui/LockedModuleView';
import { useProgramAccess } from '../../hooks/useProgramAccess';
import { useToast } from '../../context/ToastContext';
import { curriculumImportService } from '../../services/curriculum/curriculumImportService';
import ImportCourseHoursModal from '../../components/curriculum/import/ImportCourseHoursModal';
import ImportCreditLedger from '../../components/curriculum/import/ImportCreditLedger';
import ImportReviewModal from '../../components/curriculum/import/ImportReviewModal';
import ImportCurriculumSheet from '../../components/curriculum/import/ImportCurriculumSheet';
import ImportConfigureTermTable from '../../components/curriculum/import/ImportConfigureTermTable';
import ImportCurriculumDetailsModal,{ type MetadataField, type MetadataIssue } from '../../components/curriculum/import/ImportCurriculumDetailsModal';
import ImportDraftTable from '../../components/curriculum/import/ImportDraftTable';
import { matchingClassificationRule } from '../../lib/curriculumImport/classification';
import { CONFIGURE_STATUS_LABELS, configureStatus, type ConfigureStatus } from '../../lib/curriculumImport/configureStatus';
import ImportIssuesModal from '../../components/curriculum/import/ImportIssuesModal';
import type { IssueAction } from '../../components/curriculum/import/ImportIssuesPanel';
import ImportRowDetailModal from '../../components/curriculum/import/ImportRowDetailModal';
import ImportSettingsModal from '../../components/curriculum/import/ImportSettingsModal';
import ImportStepper, { type StepperStep } from '../../components/curriculum/import/ImportStepper';
import ImportTermRail, { type TermSelection } from '../../components/curriculum/import/ImportTermRail';
import ImportUploader from '../../components/curriculum/import/ImportUploader';
import { IMPORT_HEADER_GRADIENT } from '../../components/curriculum/import/importTheme';
import SourceNotes from '../../components/curriculum/SourceNotes';
import { noteScopeLabel } from '../../lib/curriculumImport/notes';
import { highlight, showTerm, termSectionId } from '../../lib/curriculumImport/sheetNavigation';
import {
  applyMapping, detectFormat, extractPdf, readTable, readXlsx, sha256Hex,
  type TableReading, type TableSource,
} from '../../lib/curriculumImport/adapters';
import {
  buildDraft, groupKey, groupTotals, isPlaced, localProblems, proposedImportCode, resolveImportProgram, toPayload,
  type GroupAttention,
} from '../../lib/curriculumImport/draft';
import { TERM_LABELS, YEAR_LABELS } from '../../lib/curriculumImport/normalize';
import { TEMPLATE_FIELDS, type ColumnMapping, type HeaderDetection } from '../../lib/curriculumImport/tabular';
import type { DraftRow, Extraction, ImportDraft, ImportResult, ImportSettings, PlacementTerm, SourceNote, UnreadRegion, ValidationResult } from '../../lib/curriculumImport/types';
import type { Program } from '../../types/curriculum';

type Step = 'upload' | 'review' | 'configure' | 'import' | 'done';
type WorkStep = Exclude<Step, 'done'>;

const STEPS: StepperStep<WorkStep>[] = [
  { id: 'upload', label: 'Upload & extract', hint: 'Choose the curriculum file' },
  { id: 'review', label: 'Edit table', hint: 'Correct extracted courses' },
  { id: 'configure', label: 'Configure', hint: 'Categories and class time' },
  { id: 'import', label: 'Import', hint: 'Review and confirm' },
];
const ORDER: WorkStep[] = STEPS.map((step) => step.id);

type StatusFilter = 'all' | ConfigureStatus;

const EXTRACTION_BUDGET_MS = 30_000;

// Classification issues go to Configure. Other course issues go to the edit table.
const CATEGORY_CODES = new Set(['unclassified', 'category_override']);

const inputClass = 'h-9 w-full rounded-lg border border-border bg-white px-3 text-[13px] text-text focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:bg-parchment disabled:text-muted';
const primaryButton = buttonClass({ variant: 'primary' });
const secondaryButton = buttonClass({ variant: 'secondary' });
// Light-on-maroon controls for the gradient header.
const headerControl = buttonClass({ variant: 'onDarkMuted', iconOnly: true });
const headerButton = buttonClass({ variant: 'onDarkMuted' });
const quietButton = buttonClass({ variant: 'secondary' });

const newRequestKey = () => (typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join(''));

interface PendingMapping {
  detection: HeaderDetection;
  table: TableSource;
  mapping: ColumnMapping;
}

export default function CurriculumImportPage() {
  const navigate = useNavigate();
  const { toast, confirm } = useToast();
  const access = useProgramAccess();
  const user = access.user;
  const curriculumBase = user?.role === 'vpaa' ? '/curriculum' : `/${user?.role ?? 'secretary'}/curriculum`;
  const importRestriction = officeManagesNoProgram(user)
    ? 'Every program in your department has an active Program Head. Only the Program Heads can import their curricula.'
    : undefined;
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => {
    abort.current?.abort();
    abort.current = null;
  }, []);

  const [rulesReviewed, setRulesReviewed] = useState(false);
  const uploadHeading = useRef<HTMLHeadingElement>(null);
  const [step, setStep] = useState<Step>('upload');
  const [file, setFile] = useState<{ name: string; size: number; format: string; sha256: string } | null>(null);
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [sheets, setSheets] = useState<TableSource[] | null>(null);
  const [pendingMapping, setPendingMapping] = useState<PendingMapping | null>(null);

  const [draft, setDraft] = useState<ImportDraft | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const programsLoading = useRef<Promise<Program[]> | null>(null);
  const [settings, setSettings] = useState<ImportSettings | null>(null);
  const defaultSettings = useRef<ImportSettings | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [setupAttempt, setSetupAttempt] = useState(0);
  // The edit table and Configure show every term. Import's rail remembers the last term it opened.
  const [railSelection, setRailSelection] = useState<TermSelection>('all');
  // Closed initially; `focus` names the field to focus when opened from a metadata error.
  const [details, setDetails] = useState<{ open: boolean; focus: MetadataField | null }>({ open: false, focus: null });
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  // The details start unreviewed after each upload; the button says so until they are opened.
  const [detailsReviewed, setDetailsReviewed] = useState(false);
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const [hoursRowId, setHoursRowId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [railOpen, setRailOpen] = useState(false);

  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [stale, setStale] = useState(true);
  const draftVersion = useRef(0);
  const [busy, setBusy] = useState<'validate' | 'commit' | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const requestKey = useRef<{ fingerprint: string; key: string } | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  useEffect(() => {
    let active = true;
    const setup = Promise.all([api.get<Program[]>('/programs'), curriculumImportService.getSettings()])
      .then(([programResponse, loadedSettings]) => {
        // Keep restricted programs so file detection never silently becomes a department-wide import.
        const options = programResponse.data.filter((program) => user?.department_id == null || program.department_id === user.department_id);
        if (active) {
          setPrograms(options);
          defaultSettings.current = loadedSettings;
          setSettings(loadedSettings);
        }
        return options;
      });
    programsLoading.current = setup;
    setup.catch((error) => {
      if (active) setSetupError(apiErrorMessage(error, 'Programs and import settings could not be loaded.'));
    });
    return () => {
      active = false;
    };
  }, [setupAttempt, user?.department_id]);

  useEffect(() => {
    if (rulesReviewed) uploadHeading.current?.focus();
  }, [rulesReviewed]);

  const closeSettings = () => {
    if (rulesReviewed) setSettingsOpen(false);
    else navigate(curriculumBase, { replace: true });
  };

  const markChanged = useCallback(() => {
    draftVersion.current += 1;
    setStale(true);
    setSubmitError(null);
  }, []);

  const saveSettings = (saved: ImportSettings) => {
    const previousRules = settings?.rules ?? [];
    setDraft((current) => current && ({
      ...current,
      rows: current.rows.map((row) => {
        if (row.category === null) return row;
        const previous = matchingClassificationRule(row.code, previousRules)?.category;
        const next = matchingClassificationRule(row.code, saved.rules)?.category;
        return row.category === previous && next && next !== previous ? { ...row, category: null } : row;
      }),
    }));
    setSettings(saved);
    markChanged();
    toast.success('Import settings saved', 'The updated rules and class hours apply to this import.');
    if (!rulesReviewed && !importRestriction) setRulesReviewed(true);
    else closeSettings();
  };

  const dirty = draft !== null && step !== 'done';
  const { state: blockerState, proceed, reset } = useBlocker(
    ({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => {
    if (blockerState !== 'blocked') return;
    let active = true;
    void confirm({
      title: 'Discard import draft?',
      message: 'Leaving this page will discard your curriculum import draft.',
      confirmLabel: 'Discard draft',
      cancelLabel: 'Keep editing',
      variant: 'warning',
    }).then(discard => {
      if (!active) return;
      if (discard) proceed?.();
      else reset?.();
    });
    return () => { active = false; };
  }, [blockerState, confirm, proceed, reset]);
  useBeforeUnload(useCallback(event => {
    if (dirty) {
      event.preventDefault();
      event.returnValue = '';
    }
  }, [dirty]));

  const startDraft = useCallback((extraction: Extraction, info: { name: string; size: number; sha256: string }, availablePrograms = programs) => {
    if (extraction.rows.length === 0) {
      setExtractError(['No course rows were found.', ...extraction.warnings].join(' '));
      return;
    }
    const next = buildDraft(extraction, { filename: info.name, size_bytes: info.size, sha256: info.sha256 });
    const isProgramHead = user?.role === 'program_head';
    next.metadata.program_id = isProgramHead
      ? user?.program_id ?? null
      : resolveImportProgram(next.detected, availablePrograms);
    setDraft(next);
    setValidation(null);
    setStale(true);
    setPendingMapping(null);
    setSheets(null);
    setRailSelection('all');
    setDetails({ open: false, focus: null });
    setDetailsReviewed(false);
    setIssuesOpen(false);
    setSelected(new Set());
    setStatusFilter('all');
    setStep('review');
  }, [programs, user?.program_id, user?.role]);

  const handleReading = useCallback((reading: TableReading | null, info: { name: string; size: number; sha256: string }, availablePrograms?: Program[]) => {
    if (!reading) {
      setExtractError('No curriculum table was found. Use a table with Course Code, Lec, Lab, and TU columns.');
      return;
    }
    if (reading.kind === 'mapping') {
      setPendingMapping({ detection: reading.detection, table: reading.table, mapping: { ...reading.detection.mapping } });
      return;
    }
    startDraft(reading.extraction, info, availablePrograms);
  }, [startDraft]);

  const cancelExtraction = (error: string | null = null) => {
    const controller = abort.current;
    if (controller === null) return;
    abort.current = null;
    controller.abort();
    setProgress(null);
    setFile(null);
    setBytes(null);
    setExtractError(error);
  };

  const handleFile = async (selectedFile: File) => {
    setExtractError(null);
    setPendingMapping(null);
    setSheets(null);
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const isCurrent = () => abort.current === controller;
    const timer = window.setTimeout(() => {
      if (isCurrent()) cancelExtraction('Extraction took longer than 30 seconds. Nothing was imported.');
    }, EXTRACTION_BUDGET_MS);
    try {
      setProgress('Reading the file');
      const data = await selectedFile.arrayBuffer();
      if (!isCurrent()) return;
      const format = detectFormat(selectedFile.name, data);
      const availablePrograms = await programsLoading.current ?? programs;
      if (!isCurrent()) return;
      const info = { name: selectedFile.name, size: selectedFile.size, format, sha256: await sha256Hex(data) };
      if (!isCurrent()) return;
      setFile(info);
      setBytes(data);

      if (format === 'pdf') {
        setProgress('Extracting PDF text');
        const extraction = await extractPdf(data, controller.signal, (page, total) => {
          if (isCurrent()) setProgress(`Extracting page ${page} of ${total}`);
        });
        if (isCurrent()) startDraft(extraction, info, availablePrograms);
      } else {
        setProgress('Reading the workbook');
        const workbook = await readXlsx(selectedFile);
        if (!isCurrent()) return;
        const usable = workbook.filter((sheet) => readTable(sheet) !== null);
        if (usable.length === 1) handleReading(readTable(usable[0]), info, availablePrograms);
        else if (usable.length === 0) handleReading(null, info);
        else setSheets(usable);
      }
    } catch (error) {
      if (isCurrent()) setExtractError(error instanceof Error ? error.message : 'The file could not be read.');
    } finally {
      window.clearTimeout(timer);
      if (isCurrent()) {
        abort.current = null;
        setProgress(null);
      }
    }
  };

  const discardDraft = async () => {
    if (draft && !(await confirm({ title: 'Discard import draft?', message: 'Your corrections are not saved anywhere and will be lost.', confirmLabel: 'Discard draft', variant: 'danger' }))) return;
    setDraft(null);
    setValidation(null);
    markChanged();
    setFile(null);
    setBytes(null);
    setSelected(new Set());
    requestKey.current = null;
    setSettings(defaultSettings.current);
    setRulesReviewed(false);
    setStep('upload');
  };

  const updateRow = useCallback((rowId: string, patch: Partial<DraftRow>) => {
    setDraft((current) => {
      if (!current) return current;
      return { ...current, rows: current.rows.map((row) => (row.row_id === rowId ? { ...row, ...patch } : row)) };
    });
    markChanged();
  }, [markChanged]);

  const setCategoryFor = (rowIds: Set<string>, category: DraftRow['category']) => {
    setDraft((current) => current && ({
      ...current,
      rows: current.rows.map((row) => {
        if (!rowIds.has(row.row_id)) return row;
        const rule = matchingClassificationRule(row.code, settings?.rules ?? []);
        return { ...row, category: category === rule?.category ? null : category };
      }),
    }));
    markChanged();
  };

  const toggleSelected = useCallback((rowIds: string[], value: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      rowIds.forEach((id) => (value ? next.add(id) : next.delete(id)));
      return next;
    });
  }, []);

  // Note placement and transcriptions are draft content: they invalidate the last check like any edit.
  const updateNotes = (notes: SourceNote[]) => {
    setDraft((current) => (current ? { ...current, notes } : current));
    markChanged();
  };

  const updateUnread = (unread: UnreadRegion[]) => {
    setDraft((current) => (current ? { ...current, unread } : current));
    markChanged();
  };

  const updateMetadata = (patch: Partial<ImportDraft['metadata']>) => {
    setDraft((current) => (current ? { ...current, metadata: { ...current.metadata, ...patch } } : current));
    markChanged();
  };

  const problems = useMemo(() => (draft ? localProblems(draft) : []), [draft]);
  const totals = useMemo(() => (draft ? groupTotals(draft) : []), [draft]);
  const issuesByRow = useMemo(() => {
    const map = new Map<string, ValidationResult['issues']>();
    for (const issue of validation?.issues ?? []) {
      if (!issue.row_id) continue;
      map.set(issue.row_id, [...(map.get(issue.row_id) ?? []), issue]);
    }
    return map;
  }, [validation]);
  const visibleIssues = useMemo(() => (stale ? new Map<string, ValidationResult['issues']>() : issuesByRow), [stale, issuesByRow]);
  const resolved = useMemo(() => new Map((stale ? [] : validation?.rows ?? []).map((row) => [row.row_id, row])), [stale, validation]);
  const validated = !!validation && !stale;
  const rows = draft?.rows;
  const classificationRules = settings?.rules;
  const rulesByRow = useMemo(() => new Map((rows ?? []).map((row) => [
    row.row_id, classificationRules && matchingClassificationRule(row.code, classificationRules),
  ])), [rows, classificationRules]);

  const errorsByGroup = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of draft?.rows ?? []) {
      if (!row.year_level || !row.semester) continue;
      const hasError = (visibleIssues.get(row.row_id) ?? []).some((issue) => issue.severity === 'error')
        || problems.some((problem) => problem.row_id === row.row_id);
      if (hasError) map.set(`${row.year_level}-${row.semester}`, (map.get(`${row.year_level}-${row.semester}`) ?? 0) + 1);
    }
    return map;
  }, [draft, visibleIssues, problems]);

  // Keep errors and notices visible in the year and term headings.
  const attention = useMemo(() => {
    const map = new Map<string, GroupAttention>();
    const bump = (key: string, field: keyof GroupAttention) => {
      const current = map.get(key) ?? { errors: 0, notices: 0 };
      map.set(key, { ...current, [field]: current[field] + 1 });
    };
    for (const row of draft?.rows ?? []) {
      const key = isPlaced(row) ? groupKey(row.year_level, row.semester) : 'unassigned';
      const issues = visibleIssues.get(row.row_id) ?? [];
      if (issues.some((issue) => issue.severity === 'error') || problems.some((problem) => problem.row_id === row.row_id)) bump(key, 'errors');
      if (issues.some((issue) => issue.severity === 'notice')) bump(key, 'notices');
    }
    return map;
  }, [draft, visibleIssues, problems]);

  const statusOf = useCallback(
    (row: DraftRow) => configureStatus(row, rulesByRow.get(row.row_id), visibleIssues.get(row.row_id)),
    [rulesByRow, visibleIssues],
  );

  const statusCounts = useMemo(() => {
    const counts = new Map<ConfigureStatus, number>();
    for (const row of draft?.rows ?? []) counts.set(statusOf(row), (counts.get(statusOf(row)) ?? 0) + 1);
    return counts;
  }, [draft, statusOf]);

  const visibleRows = useMemo(() => {
    const rows = draft?.rows ?? [];
    return step !== 'configure' || statusFilter === 'all' ? rows : rows.filter((row) => statusOf(row) === statusFilter);
  }, [draft, step, statusFilter, statusOf]);

  const programRestricted = !officeCanManageProgram(draft?.metadata.program_id, user);
  const requiresProgram = isDepartmentOfficeUser(user) && Array.isArray(user?.can_edit_program_ids)
    && user.can_edit_program_ids.length < (user.department_program_count ?? programs.length);
  const accessBlocker = !access.ready
    ? access.error ? 'Program permissions could not be refreshed. Reload this page to try again.' : 'Checking program permissions…'
    : programRestricted ? PROGRAM_HEAD_MANAGED_MESSAGE
      : requiresProgram && draft?.metadata.program_id == null ? 'Choose a program without an active Program Head. Department-wide imports are restricted while any program has a Program Head.' : null;

  const canValidate = accessBlocker === null && problems.length === 0;
  const runValidation = useCallback(async () => {
    if (!draft || !settings || !canValidate) return;
    const checkedVersion = draftVersion.current;
    setBusy('validate');
    setSubmitError(null);
    try {
      const next = await curriculumImportService.validate(toPayload(draft, settings));
      if (checkedVersion !== draftVersion.current) return;
      setValidation(next);
      setStale(false);
    } catch (error) {
      if (checkedVersion === draftVersion.current) {
        setSubmitError(apiErrorStatus(error) === undefined
          ? 'Could not reach the server to validate the draft. Try again.'
          : apiErrorMessage(error, 'The draft could not be validated.'));
      }
    } finally {
      setBusy(null);
    }
  }, [canValidate, draft, settings]);

  useEffect(() => {
    if (step !== 'import' || !stale || busy !== null || submitError || details.open || settingsOpen || !canValidate) return;
    let active = true;
    queueMicrotask(() => {
      if (active) void runValidation();
    });
    return () => { active = false; };
  }, [step, stale, busy, submitError, details.open, settingsOpen, canValidate, runValidation]);

  const commit = async () => {
    if (!draft || !settings || !validation || stale || !validation.valid || accessBlocker) return;
    if (requestKey.current?.fingerprint !== validation.fingerprint) {
      requestKey.current = { fingerprint: validation.fingerprint, key: newRequestKey() };
    }
    setBusy('commit');
    setSubmitError(null);
    try {
      // The single confirmation names the reviewed outcome by its fingerprint; the server checks it again.
      const imported = await curriculumImportService.commit(toPayload(draft, settings, {
        requestKey: requestKey.current.key,
        fingerprint: validation.fingerprint,
        expectedSettingsRevision: validation.settings_revision,
        confirmed: true,
      }));
      invalidateCacheGroups('curriculum', 'courses', 'schedules', 'dashboards');
      setResult(imported);
      setStep('done');
    } catch (error) {
      const response = (error as { response?: { status?: number; data?: { validation?: ValidationResult } } }).response;
      if (response?.status === 422 && response.data?.validation) {
        setValidation(response.data.validation);
        setStale(false);
      } else if (response?.status === 409) {
        setStale(true);
      }
      // The draft and request key are kept, so a retry after a network failure returns the recorded outcome.
      setSubmitError(apiErrorMessage(error, 'The import did not finish. Your draft is kept; try again.'));
    } finally {
      setBusy(null);
    }
  };

  const focusRow = (rowId: string, destination: 'review' | 'configure') => {
    if (!draft?.rows.some((row) => row.row_id === rowId)) return;
    changeView();
    setStep(destination);
    // Wait for the destination table and for the results dialog to restore focus.
    window.setTimeout(() => {
      const element = document.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(rowId)}"]`);
      element?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      highlight(element);
      if (destination === 'configure') {
        element?.querySelector<HTMLElement>('[data-edit-course]')?.focus();
        setOpenRowId(rowId);
      } else {
        element?.querySelector<HTMLElement>('input, select, button')?.focus();
      }
    }, 50);
  };

  const openRow = draft?.rows.find((row) => row.row_id === openRowId) ?? null;
  const hoursRow = draft?.rows.find((row) => row.row_id === hoursRowId) ?? null;
  const counts = validation?.counts;
  const canImport = validated && !!validation?.valid && busy === null && accessBlocker === null;
  const program = programs.find((candidate) => candidate.id === draft?.metadata.program_id) ?? null;
  const programText = program ? programLabel(program)
    : draft?.metadata.program_id === undefined ? 'Choose a program' : 'All programs in the department';
  const currentIndex = step === 'done' ? ORDER.length : ORDER.indexOf(step);
  const completed = new Set(ORDER.filter((_, index) => draft !== null && index < currentIndex));
  const unplaced = draft?.rows.filter((row) => !isPlaced(row)).length ?? 0;
  const railTitle = railSelection === 'all' ? 'All courses' : `${YEAR_LABELS[railSelection.year]}, ${TERM_LABELS[railSelection.term]}`;
  const selectedInView = visibleRows.filter((row) => selected.has(row.row_id));
  const allInViewSelected = visibleRows.length > 0 && selectedInView.length === visibleRows.length;
  // Changing what is visible drops the status filter and any selection, so no hidden row is edited in bulk.
  const changeView = () => {
    setStatusFilter('all');
    setSelected(new Set());
  };
  const filterStatus = (filter: StatusFilter) => {
    setStatusFilter(filter);
    setSelected(new Set());
  };
  const goTo = (next: WorkStep) => {
    setSelected(new Set());
    setStep(next);
    setSubmitError(null);
  };

  // Stable, because the edit table rebuilds (and remounts) its cells whenever its onChange changes, which would drop focus.
  const changeRow = updateRow;

  const courseCodes = new Map((draft?.rows ?? []).map((row) => [row.row_id, row.code.trim() || row.row_id]));
  const documentNotes = draft && draft.notes.length > 0 && (
    <SourceNotes
      className="mt-4"
      title="Notes from the curriculum document"
      notes={draft.notes.map((note) => ({ ...note, label: noteScopeLabel(note.scope, note.scope.level === 'course' ? courseCodes.get(note.scope.row_id) : null) }))}
    />
  );

  const proposedCode = draft ? proposedImportCode(draft.metadata) : null;
  const cmoPartial = !!draft && !draft.metadata.cmo_number.trim() !== !draft.metadata.cmo_series.trim();
  const codeText = validated ? validation!.metadata.code : proposedCode ?? 'Assigned automatically';
  const codeHint = validated
    ? 'Confirmed by the last check. The import assigns it again and adds a suffix if it was taken meanwhile.'
    : proposedCode
      ? 'Proposed from the CMO. Step 4 checks the code and adds a suffix if it is taken.'
      : cmoPartial
        ? 'Enter both the CMO number and the series, or clear both.'
        : 'No CMO is given, so the program and effective year name the code.';
  const metadataFields: MetadataField[] = ['name', 'program_id', 'effective_school_year', 'cmo_number', 'cmo_series'];
  const asMetadataField = (field: string | null | undefined): MetadataField | null => {
    const name = field?.startsWith('metadata.') ? field.slice('metadata.'.length) : null;
    return name && (metadataFields as string[]).includes(name) ? name as MetadataField : null;
  };
  // Local problems always count; server errors only while the last check is current.
  const metadataIssues: MetadataIssue[] = [
    ...problems.filter((problem) => problem.row_id === null).map((problem) => ({ field: asMetadataField(problem.field), message: problem.message })),
    ...(stale ? [] : validation?.issues ?? []).filter((issue) => issue.severity === 'error').map((issue) => ({ field: asMetadataField(issue.field), message: issue.message })),
  ].filter((issue): issue is MetadataIssue => issue.field !== null);
  const metadataNeedsFix = metadataIssues.length > 0;
  const openDetails = (focus: MetadataField | null = null) => {
    setDetails({ open: true, focus });
    setDetailsReviewed(true);
  };

  // Counts for the Validation results entry point. Local problems block sending, so they never coexist with
  // current server results; the key check still guards against counting one finding twice. Notices are facts
  // for the review, never pending tasks.
  const localKeys = new Set(problems.map((problem) => `${problem.row_id}:${problem.field}`));
  const freshIssues = validation && !stale ? validation.issues : [];
  const errorCount = problems.length + freshIssues.filter((issue) => issue.severity === 'error' && !localKeys.has(`${issue.row_id}:${issue.field}`)).length;
  const noticeCount = freshIssues.filter((issue) => issue.severity === 'notice').length;
  const lastCheck = validation && stale
    ? { errors: validation.issues.filter((issue) => issue.severity === 'error').length, notices: validation.issues.filter((issue) => issue.severity === 'notice').length }
    : null;
  const checking = step === 'import' && busy === 'validate';
  const issueState = checking ? 'checking' : !validation ? 'unchecked' : stale ? 'stale' : errorCount > 0 ? 'blocked' : 'ready';
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const issuesStatus = (step === 'import' && !validated ? submitError : null) ?? {
    checking: 'Checking the draft for errors and notices.',
    unchecked: problems.length > 0 ? 'Not validated. The draft problems below were found in your browser.' : 'The server checks the draft in Step 4.',
    stale: 'Changed since the last check. Server results below are from that check.',
    blocked: 'Results of the latest check of the whole draft. Errors block the import until corrected.',
    ready: 'Validated: nothing blocks the import. Notices are shown in the review.',
  }[issueState];
  const lastCheckText = lastCheck && lastCheck.errors + lastCheck.notices > 0
    ? `last check: ${[lastCheck.errors ? plural(lastCheck.errors, 'error') : null, lastCheck.notices ? plural(lastCheck.notices, 'notice') : null].filter(Boolean).join(', ')}`
    : null;

  const issueAction = (issue: { key: string; code: string; row_id: string | null; field: string | null }): IssueAction | null => {
    if (issue.row_id) {
      const destination = CATEGORY_CODES.has(issue.code) || issue.field === 'category' ? 'configure' : 'review';
      return { label: 'Show course', onClick: () => { setIssuesOpen(false); focusRow(issue.row_id!, destination); } };
    }
    const field = asMetadataField(issue.field);
    if (field) return { label: 'Open curriculum details', onClick: () => { setIssuesOpen(false); openDetails(field); } };
    const group = issue.key.match(/:(\d)-(\d)$/);
    if (group && isPlaced({ year_level: Number(group[1]), semester: Number(group[2]) as PlacementTerm })) {
      const year = Number(group[1]);
      const term = Number(group[2]) as PlacementTerm;
      return {
        label: 'Show term',
        onClick: () => {
          setIssuesOpen(false);
          changeView();
          setStep((current) => (current === 'import' ? 'review' : current));
          window.setTimeout(() => showTerm(termSectionId(year, term)), 50);
        },
      };
    }
    return null;
  };

  const validationStatus = !validation
    ? 'Not validated yet'
    : stale
      ? 'Changed since the last check'
      : validation.valid
        ? 'Ready to import'
        : counts?.errors ? `${counts.errors} error${counts.errors === 1 ? '' : 's'} to correct` : 'Ready to review';

  const importBlocker = canImport || busy !== null ? null
    : accessBlocker ?? (problems.length > 0 ? `Import is blocked: ${plural(problems.length, 'draft problem')} to fix.`
      : !validated ? submitError ? 'Import is blocked until validation succeeds.' : null
        : `Import is blocked: ${plural(errorCount, 'error')} to correct.`);

  const issueBadges = (onDark: boolean) => (
    <>
      {errorCount > 0 && <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${onDark ? 'bg-red-50 text-red-800' : 'bg-red-50 text-red-700 ring-1 ring-red-200'}`}>{plural(errorCount, 'error')}</span>}
      {noticeCount > 0 && <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${onDark ? 'bg-[#C9952A] text-[#36060b]' : 'bg-accent/15 text-[#7a5410]'}`}>{plural(noticeCount, 'notice')}</span>}
      {issueState === 'checking' && <span className="text-[11px] font-semibold text-muted">Checking draft…</span>}
      {issueState === 'unchecked' && <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${onDark ? 'bg-white/15 text-white' : 'text-muted'}`}>{errorCount > 0 ? 'found in your browser, not validated' : 'Not validated'}</span>}
      {issueState === 'stale' && <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${onDark ? 'bg-white/15 text-white' : 'text-muted'}`}>Changed since last check</span>}
      {issueState === 'ready' && <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${onDark ? 'bg-emerald-50 text-emerald-800' : 'text-emerald-800'}`}>Ready to review</span>}
    </>
  );
  // The badges' text runs together for screen readers, so the buttons carry a spoken summary.
  const issuesLabel = `Validation results: ${[
    errorCount > 0 ? plural(errorCount, 'error') : null,
    noticeCount > 0 ? plural(noticeCount, 'notice') : null,
    issueState === 'checking' ? 'checking draft' : null,
    issueState === 'unchecked' ? 'not validated' : null,
    issueState === 'stale' ? `changed since last check${lastCheckText ? ` (${lastCheckText})` : ''}` : null,
    issueState === 'ready' ? 'ready to review' : null,
  ].filter(Boolean).join(', ')}`;
  const issuesControl = draft && (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <button type="button" onClick={() => setIssuesOpen(true)} aria-label={issuesLabel} className={secondaryButton}>
        <ListChecks size={15} aria-hidden="true" /> Validation results
      </button>
      <span className="flex flex-wrap items-center gap-1.5 text-[13px]" data-testid="issue-counts">{issueBadges(false)}</span>
    </div>
  );
  // Step 4's entry point sits in its gradient heading.
  const issuesHeaderButton = draft && (
    <button type="button" onClick={() => setIssuesOpen(true)} aria-label={issuesLabel} className={`${secondaryButton} h-auto min-h-9 shrink-0 flex-wrap py-1.5`}>
      <ListChecks size={15} aria-hidden="true" /> Validation results
      <span className="flex flex-wrap items-center gap-1" data-testid="issue-badges">{issueBadges(false)}</span>
    </button>
  );

  // One heading per working step: where the step sits in the flow, what it is for, and its actions.
  const stepHeading = (number: number, title: string, description: string, actions: ReactNode) => (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <div className="min-w-0 flex-1 basis-72">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-stage-warnText">Step {number} of {STEPS.length}</p>
        <h2 id="step-heading" className="mt-0.5 text-base font-semibold text-text">{title}</h2>
        <p className="mt-0.5 max-w-3xl text-[13px] text-muted">{description}</p>
      </div>
      {stepActions(actions)}
    </div>
  );

  const detailsBar = draft && (
    <div className={`mt-3 overflow-hidden rounded-xl border bg-white ${metadataNeedsFix ? 'border-red-200' : 'border-border'}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3">
        <dl className="grid min-w-0 flex-1 basis-80 grid-cols-1 gap-x-6 gap-y-2 text-[13px] sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.2fr)]">
          <div className="min-w-0"><dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Program</dt><dd className="truncate font-semibold text-text">{programText}</dd></div>
          <div className="min-w-0"><dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">School year</dt><dd className="font-semibold tabular-nums text-text">{draft.metadata.effective_school_year.trim() || '—'}</dd></div>
          <div className="min-w-0"><dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Code</dt><dd className="truncate font-semibold text-text">{codeText}{!validated && proposedCode && <span className="ml-1.5 rounded bg-accent/15 px-1.5 text-[11px] font-bold text-stage-warnText">Proposed</span>}</dd></div>
        </dl>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => openDetails()} className={secondaryButton}>
            <FileText size={15} aria-hidden="true" /> Curriculum details
            {(metadataNeedsFix || !detailsReviewed) && (
              <span className={`flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[11px] font-black leading-none text-white ${metadataNeedsFix ? 'bg-red-600' : 'bg-accent'}`}>
                <span aria-hidden="true">!</span>
                <span className="sr-only">{metadataNeedsFix ? ', needs correction' : ', not reviewed yet'}</span>
              </span>
            )}
          </button>
          {metadataNeedsFix && (
            <button type="button" onClick={() => openDetails(metadataIssues[0].field)} className={buttonClass({ variant: 'dangerSoft', size: 'sm' })}>
              <AlertOctagon size={13} aria-hidden="true" /> Needs correction
            </button>
          )}
          {issuesControl}
        </div>
      </div>
      {metadataNeedsFix && (
        <ul className="space-y-1 border-t border-red-200 bg-red-50/60 px-4 py-2 text-[13px]">
          {metadataIssues.map((issue) => (
            <li key={`${issue.field}:${issue.message}`} className="flex flex-wrap items-center gap-x-3">
              <AlertOctagon size={13} className="shrink-0 text-red-700" aria-hidden="true" />
              <span className="text-red-800">{issue.message}</span>
              <button type="button" onClick={() => openDetails(issue.field)} className="text-xs font-bold text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">Fix</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  // The check's state colors the strip: problems red, out of date amber, ready green, otherwise neutral.
  const statusTone = problems.length > 0 || (validated && !validation?.valid)
    ? 'border-red-200 bg-red-50/60'
    : validation && stale
      ? 'border-accent/40 bg-accent/[0.07]'
      : validated && validation?.valid
        ? 'border-emerald-200 bg-emerald-50/60'
        : 'border-border bg-parchment/50';
  // Status for the actions in the heading, directly under them, so a check's outcome shows where it was started.
  const statusStrip = (content: ReactNode) => (
    <>
      <div className={`mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border px-3 py-2 text-[13px] ${statusTone}`} role="status">{content}</div>
      {submitError && (
        <p role="alert" className="mt-2 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-800">
          <AlertOctagon size={15} className="mt-0.5 shrink-0" aria-hidden="true" />{submitError}
        </p>
      )}
    </>
  );
  const stepActions = (actions: ReactNode) => <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>;

  const validateButton = (
    <button type="button" onClick={() => void runValidation()} disabled={busy !== null || !canValidate} title={accessBlocker ?? undefined} className={secondaryButton}>
      {busy === 'validate' ? <Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <ShieldCheck size={15} aria-hidden="true" />}
      {busy === 'validate' ? 'Validating…' : 'Validate'}
    </button>
  );

  const statusLine = (
    <span className={`flex items-center gap-1.5 ${validated && validation?.valid ? 'font-semibold text-emerald-800' : validation && stale ? 'text-stage-warnText' : 'text-muted'}`}>
      {problems.length > 0
        ? <AlertOctagon size={15} className="text-red-700" aria-hidden="true" />
        : validated && validation?.valid ? <CheckCircle2 size={15} aria-hidden="true" /> : <Clock3 size={15} aria-hidden="true" />}
      {problems.length > 0 ? <span className="font-semibold text-red-700">{problems.length} problem{problems.length === 1 ? '' : 's'} to fix in the draft</span> : validationStatus}
    </span>
  );

  if (importRestriction && rulesReviewed) {
    return <LockedModuleView moduleName="Curriculum Import" message={importRestriction} />;
  }

  return (
    <div className="w-full space-y-4 font-sans">
      <header className="rounded-xl border border-border bg-white">
        <div className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 ${!rulesReviewed || step === 'done' ? 'rounded-[11px]' : 'rounded-t-[11px]'} ${IMPORT_HEADER_GRADIENT}`}>
          <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
            <Link to={curriculumBase} className={`${headerControl} w-9 shrink-0`} aria-label="Back to curriculum list"><ArrowLeft size={16} /></Link>
            <div className="min-w-0">
              <h1 className="truncate text-xl font-semibold text-white">Import curriculum</h1>
              <p className="truncate text-[13px] text-amber-50/85" title={file?.name}>{file ? file.name : 'Create a new curriculum from a reviewed document'}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {rulesReviewed && settings && (
              <button type="button" onClick={() => setSettingsOpen(true)} className={headerButton}>
                <Settings2 size={15} aria-hidden="true" /> Import settings
              </button>
            )}
            {draft && step !== 'done' && <button type="button" onClick={() => void discardDraft()} className={headerButton}>Discard draft</button>}
          </div>
        </div>
        {rulesReviewed && step !== 'done' && (
          <div className="px-4 py-3 sm:px-6">
            <ImportStepper
              steps={STEPS}
              current={step as WorkStep}
              completed={completed}
              isReachable={(id) => (id === 'upload' ? !draft : !!draft)}
              onSelect={goTo}
            />
          </div>
        )}
      </header>

      {setupError && (
        <LoadErrorBanner message={setupError} onRetry={() => {
          setSetupError(null);
          setSetupAttempt((attempt) => attempt + 1);
        }} />
      )}
      {!rulesReviewed && !settings && !setupError && (
        <div role="status" aria-label="Loading classification rules" className="grid min-h-[60vh] place-items-center text-primary">
          <Loader2 size={32} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
        </div>
      )}
      {importRestriction && <LockedModuleView moduleName="Curriculum Import" message={importRestriction} />}

      {draft && accessBlocker && step !== 'import' && step !== 'done' && (
        <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{accessBlocker}</p>
      )}

      {rulesReviewed && step === 'upload' && (
        <section aria-labelledby="upload-heading" className="rounded-xl border border-border bg-white px-4 py-4 sm:px-6">
          <div className="mb-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-stage-warnText">Step 1 of {STEPS.length}</p>
            <h2 id="upload-heading" ref={uploadHeading} tabIndex={-1} className="mt-0.5 text-base font-semibold text-text">Upload the curriculum file</h2>
            <p className="mt-0.5 text-[13px] text-muted">Upload a PDF or Excel (.xlsx) file, then review it before importing.</p>
          </div>
          <ImportUploader
            file={file}
            progress={progress}
            error={extractError}
            needsInput={!!sheets || !!pendingMapping}
            onFile={(selectedFile) => void handleFile(selectedFile)}
            onCancel={() => cancelExtraction()}
          >
            {sheets && (
              <fieldset className="rounded-xl border border-accent/40 bg-white">
                <legend className="sr-only">Choose a sheet</legend>
                <div className="flex items-start gap-2.5 rounded-t-xl border-b border-accent/30 bg-accent/[0.07] px-4 py-2.5">
                  <AlertTriangle size={15} className="mt-0.5 shrink-0 text-stage-warnText" aria-hidden="true" />
                  <div>
                    <p className="text-[13px] font-semibold text-text" aria-hidden="true">Choose a sheet</p>
                    <p className="text-xs text-muted">Several sheets in this workbook contain course tables. Pick the one to import.</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 px-4 py-3">
                  {sheets.map((sheet) => (
                    <button key={sheet.label} type="button" onClick={() => file && handleReading(readTable(sheet), file)} className={quietButton}>
                      <FileSpreadsheet size={15} className="text-primary" aria-hidden="true" /> {sheet.label}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
            {pendingMapping && file && (() => {
              const requiredFields = TEMPLATE_FIELDS.filter((item) => item.required);
              const matched = requiredFields.filter((item) => pendingMapping.mapping[item.field] !== undefined).length;
              return (
                <fieldset className="rounded-xl border border-accent/40 bg-white">
                  <legend className="sr-only">Match the columns</legend>
                  <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 rounded-t-xl border-b border-accent/30 bg-accent/[0.07] px-4 py-2.5">
                    <div className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">
                      <AlertTriangle size={15} className="mt-0.5 shrink-0 text-stage-warnText" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-text" aria-hidden="true">Match the columns</p>
                        <p className="text-xs text-muted">Pick the column for each field. Fill in any missing values in the edit table.</p>
                      </div>
                    </div>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${matched === requiredFields.length ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : 'bg-white text-stage-warnText ring-accent/40'}`}>
                      {matched} of {requiredFields.length} required matched
                    </span>
                  </div>
                  <div className="space-y-3 px-4 py-3">
                    {(pendingMapping.detection.missing.length > 0 || pendingMapping.detection.ambiguous.length > 0) && (
                      <ul className="space-y-1 text-[13px] text-text">
                        {pendingMapping.detection.missing.length > 0 && <li><span className="font-semibold">Not found:</span> {pendingMapping.detection.missing.join(', ')}.</li>}
                        {pendingMapping.detection.ambiguous.length > 0 && <li><span className="font-semibold">More than one column fits:</span> {pendingMapping.detection.ambiguous.join(', ')}.</li>}
                      </ul>
                    )}
                    <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
                      {TEMPLATE_FIELDS.map(({ field, label, required }) => {
                        const unset = pendingMapping.mapping[field] === undefined;
                        return (
                          <label key={field} className="flex items-center justify-between gap-3 text-[13px]">
                            <span className="flex min-w-0 items-center gap-1.5 font-semibold text-text">
                              {unset
                                ? <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${required ? 'bg-accent' : 'bg-border'}`} aria-hidden="true" />
                                : <Check size={13} className="shrink-0 text-emerald-700" aria-hidden="true" />}
                              {label}{required && <span className="text-red-700" aria-hidden="true"> *</span>}
                            </span>
                            <select value={pendingMapping.mapping[field] ?? ''} onChange={(event) => setPendingMapping({ ...pendingMapping, mapping: { ...pendingMapping.mapping, [field]: event.target.value === '' ? undefined : Number(event.target.value) } })} className={`${inputClass} w-48 shrink-0 ${unset && required ? 'border-accent/60' : ''}`}>
                              <option value="">Not in file</option>
                              {pendingMapping.detection.headers.map((header, column) => <option key={column} value={column}>{header || `Column ${column + 1}`}</option>)}
                            </select>
                          </label>
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                      <p className="text-xs text-muted"><span className="text-red-700" aria-hidden="true">*</span> Required for every course row.</p>
                      <button type="button" onClick={() => startDraft(applyMapping(pendingMapping.table, pendingMapping.detection, pendingMapping.mapping), file)} className={primaryButton}>
                        Use these columns <ArrowRight size={15} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </fieldset>
              );
            })()}
          </ImportUploader>
        </section>
      )}

      {draft && (step === 'review' || step === 'configure' || step === 'import') && (
        <div className={step === 'import' ? 'grid items-start gap-4 lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[17.5rem_minmax(0,1fr)]' : ''}>
          {step === 'import' && (
          <div className="lg:sticky lg:top-4">
            <button type="button" onClick={() => setRailOpen((open) => !open)} aria-expanded={railOpen} aria-controls="import-term-rail" className={`${quietButton} w-full justify-between lg:hidden`}>
              <span>Terms: {railTitle}</span>
              <span className="text-muted">{railOpen ? 'Hide' : 'Show'}</span>
            </button>
            <div id="import-term-rail" className={`${railOpen ? 'mt-2 block' : 'hidden'} lg:mt-0 lg:block`}>
            <ImportTermRail
              totals={totals}
              rowCount={draft.rows.length}
              unplacedCount={unplaced}
              errorsByGroup={errorsByGroup}
              selection={railSelection}
              onSelect={(selection) => {
                setRailOpen(false);
                setRailSelection(selection);
                goTo('review');
                if (selection !== 'all') window.setTimeout(() => showTerm(termSectionId(selection.year, selection.term)), 50);
              }}
            />
            </div>
          </div>
          )}

          <section aria-labelledby="step-heading" className="min-w-0 rounded-xl border border-border bg-white px-4 pb-5 pt-4 sm:px-6">
            {step === 'review' && (
              <>
                {/* The sheet is long, so each step's actions sit in its heading rather than below every term. */}
                {stepHeading(
                  2,
                  'Edit the extracted curriculum',
                  'Correct the extracted courses directly in the table. Open a course to compare it with the document.',
                  <button type="button" onClick={() => goTo('configure')} className={primaryButton}>
                    <Check size={15} aria-hidden="true" /> Done editing
                  </button>,
                )}
                {statusStrip(statusLine)}

                {detailsBar}
                {(draft.warnings.length > 0 || draft.unread.length > 0) && (
                  <div className="mt-3 rounded-xl border border-accent/40 bg-accent/[0.06] px-4 py-2.5">
                    <p className="flex items-center gap-2 text-[13px] font-semibold text-text">
                      <AlertTriangle size={15} className="shrink-0 text-stage-warnText" aria-hidden="true" />
                      Check these parts of the document
                    </p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-11 text-[13px] text-text marker:text-accent">
                      {draft.warnings.map((warning) => <li key={warning}>{warning}</li>)}
                      {draft.unread.map((region, index) => (
                        <li key={`unread-${index}`}>
                          {region.page ? `Page ${region.page}: ` : ''}
                          {region.reason === 'image'
                            ? 'an image in the course area was not read. Check it, then answer it in Curriculum details.'
                            : `text was not recognised as a course or note: "${region.text ?? ''}". Check it, then answer it in Curriculum details.`}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}

            {step === 'configure' && (
              <>
                {stepHeading(
                  3,
                  'Configure categories and class time',
                  'Select Edit to change a course’s category. Select its weekly hours to adjust its hours per unit.',
                  <>
                    <button type="button" onClick={() => goTo('review')} className={secondaryButton}><ArrowLeft size={15} aria-hidden="true" /> Back</button>
                    <button type="button" onClick={() => goTo('import')} className={primaryButton}>
                      Continue to Import <ArrowRight size={15} aria-hidden="true" />
                    </button>
                  </>,
                )}
                {statusStrip(statusLine)}
                {detailsBar}
              </>
            )}

            {(step === 'review' || step === 'configure') && (
              <>
                {documentNotes}
                {step === 'review' ? (
                  <ImportCurriculumSheet
                    className="mt-4"
                    rows={draft.rows}
                    totals={totals}
                    attention={attention}
                    stacked
                    renderTerm={(term) => (
                      <ImportDraftTable
                        rows={term.rows}
                        group={term.group}
                        issuesByRow={visibleIssues}
                        onChange={changeRow}
                        onOpenRow={setOpenRowId}
                        ariaLabel={`${term.label}, editable courses`}
                      />
                    )}
                  />
                ) : (
                  <>
                    <div className="mt-4 flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-parchment/50 px-3 py-2" role="group" aria-label="Filter by status">
                      <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-muted" aria-hidden="true">Status</span>
                      {(['all', 'needs_category', 'invalid', 'override', 'rule', 'manual'] as StatusFilter[]).map((filter) => {
                        const count = filter === 'all' ? draft.rows.length : statusCounts.get(filter) ?? 0;
                        if (filter !== 'all' && count === 0 && statusFilter !== filter) return null;
                        const active = statusFilter === filter;
                        return (
                          <button key={filter} type="button" aria-pressed={active} onClick={() => filterStatus(filter)} className={`selection-indicator inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${active ? '' : 'border-border bg-white text-text hover:border-primary/50'}`}>
                            {filter === 'all' ? 'All' : CONFIGURE_STATUS_LABELS[filter]}
                            <span className="selection-indicator-count rounded-full px-1.5 tabular-nums">{count}</span>
                          </button>
                        );
                      })}
                    </div>
                    <ImportCurriculumSheet
                      className="mt-3"
                      rows={draft.rows}
                      totals={totals}
                      attention={attention}
                      isVisible={statusFilter === 'all' ? undefined : (row) => statusOf(row) === statusFilter}
                      stickyActions={
                        <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                          <input
                            type="checkbox"
                            aria-label="Select all courses in this view"
                            checked={allInViewSelected}
                            ref={(element) => { if (element) element.indeterminate = selectedInView.length > 0 && !allInViewSelected; }}
                            onChange={(event) => toggleSelected(visibleRows.map((row) => row.row_id), event.target.checked)}
                            className="h-4 w-4 accent-primary"
                          />
                          {selectedInView.length === 0 ? (
                            <span className="text-xs text-muted">Select courses to set their category together.</span>
                          ) : (
                            <>
                              <span className="rounded-full bg-primary/[0.07] px-2 py-0.5 text-xs font-bold text-primary">{selectedInView.length} selected</span>
                              <span className="ml-1 text-xs text-muted">Set category:</span>
                              {(['major', 'minor'] as const).map((category) => (
                                <button key={category} type="button" onClick={() => setCategoryFor(new Set(selectedInView.map((row) => row.row_id)), category)} className={buttonClass({ variant: 'accentSoft', size: 'sm' })}>{category === 'major' ? 'Major' : 'Minor'}</button>
                              ))}
                              <button type="button" onClick={() => setCategoryFor(new Set(selectedInView.map((row) => row.row_id)), null)} className={buttonClass({ variant: 'secondary', size: 'sm' })}>Use rule</button>
                              <button type="button" onClick={() => toggleSelected(selectedInView.map((row) => row.row_id), false)} className={buttonClass({ variant: 'ghost', size: 'sm' })}>Clear selection</button>
                            </>
                          )}
                        </div>
                      }
                      renderTermActions={(term) => {
                        const ids = term.rows.map((row) => row.row_id);
                        const count = ids.filter((id) => selected.has(id)).length;
                        return ids.length > 0 && (
                          <input
                            type="checkbox"
                            aria-label={`Select all courses in ${term.label}`}
                            checked={count === ids.length}
                            ref={(element) => { if (element) element.indeterminate = count > 0 && count < ids.length; }}
                            onChange={(event) => toggleSelected(ids, event.target.checked)}
                            className="h-4 w-4 accent-primary"
                          />
                        );
                      }}
                      renderTerm={(term) => (
                        <ImportConfigureTermTable
                          headingId={term.headingId}
                          rows={term.rows}
                          showPlacement={term.unassigned}
                          issuesByRow={visibleIssues}
                          resolved={resolved}
                          rulesByRow={rulesByRow}
                          settings={settings}
                          selected={selected}
                          onToggleSelected={toggleSelected}
                          onOpenRow={setOpenRowId}
                          onEditHours={setHoursRowId}
                        />
                      )}
                    />
                  </>
                )}
              </>
            )}

            {step === 'import' && (
              <>
                {stepHeading(
                  4,
                  'Review and import',
                  "An automatic summary of what will be created, from the server's check of the whole draft. Confirm it once to import.",
                  <>
                    {issuesHeaderButton}
                    <button type="button" onClick={() => goTo('configure')} className={secondaryButton}><ArrowLeft size={15} aria-hidden="true" /> Back</button>
                    {validateButton}
                    <button type="button" onClick={() => void commit()} disabled={!canImport} aria-describedby={importBlocker ? 'import-blocker' : undefined} className={primaryButton}>
                      {busy === 'commit' && <Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />}
                      {busy === 'commit' ? 'Importing…' : 'Confirm and import'}
                    </button>
                  </>,
                )}
                {statusStrip(
                  <>
                    <span className="flex items-center gap-1.5 text-muted"><ShieldCheck size={15} aria-hidden="true" /> Assign the new curriculum to sections from the Sections page.</span>
                    {importBlocker && (
                      <span className="flex items-center gap-1.5 text-xs font-semibold text-red-700">
                        <AlertOctagon size={13} aria-hidden="true" />
                        <span id="import-blocker">{importBlocker}</span>
                        {errorCount > 0 && <button type="button" onClick={() => setIssuesOpen(true)} className="whitespace-nowrap font-bold text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">View issues</button>}
                      </span>
                    )}
                  </>,
                )}

                {validated && validation ? (
                  <div className="mt-4 overflow-hidden rounded-xl border border-border bg-white">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-parchment/50 px-4 py-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-text">{draft.metadata.name}</p>
                        <p className="text-xs text-muted">
                          <span aria-label="Assigned internal code" className="font-semibold text-text">{validation.metadata.code}</span>
                          {' · '}{programText} · {draft.metadata.effective_school_year} · <span className="capitalize">{validation.metadata.status}</span>
                        </p>
                      </div>
                      <button type="button" onClick={() => setReviewOpen(true)} className={primaryButton}>
                        <List size={15} aria-hidden="true" /> View all courses and summary
                      </button>
                    </div>
                    <dl className="grid grid-cols-2 gap-px bg-border text-[13px] sm:grid-cols-4">
                      {[
                        { label: 'Courses', value: validation.rows.length, tone: 'text-text' },
                        { label: 'Units', value: validation.totals.calculated.tu, tone: 'text-text' },
                        { label: 'Changes', value: validation.changes.filter((change) => !change.formatting).length, tone: 'text-text' },
                        { label: 'Notices', value: noticeCount, tone: noticeCount ? 'text-stage-warnText' : 'text-text' },
                      ].map((stat) => (
                        <div key={stat.label} className="bg-white px-4 py-2.5">
                          <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">{stat.label}</dt>
                          <dd className={`text-lg font-bold leading-tight tabular-nums ${stat.tone}`}>{stat.value}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ) : (
                  <div className="mt-4 flex items-start gap-3 rounded-xl border border-dashed border-border bg-parchment/40 px-4 py-4" role="status">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-muted ring-1 ring-border" aria-hidden="true">
                      <ShieldCheck size={16} />
                    </span>
                    <p className="text-[13px] text-muted">
                      <span className="block font-semibold text-text">{checking ? 'Checking the draft for errors and notices…' : 'The import summary appears after validation.'}</span>
                    </p>
                  </div>
                )}

                <div className="mt-5"><ImportCreditLedger totals={totals} rowCount={draft.rows.length} /></div>
              </>
            )}
          </section>
        </div>
      )}

      {step === 'done' && result && (
        <section aria-labelledby="done-heading" className="overflow-hidden rounded-xl border border-border bg-white" aria-live="polite">
          <div className="flex items-start gap-3 border-b border-emerald-200 bg-emerald-50/60 px-4 py-4 sm:px-6">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-white" aria-hidden="true">
              <CheckCircle2 size={18} />
            </span>
            <div className="min-w-0">
              <h2 id="done-heading" className="text-base font-semibold text-text">{result.replayed ? 'This import was already completed' : 'Curriculum imported'}</h2>
              <p className="mt-0.5 text-[13px] text-text">
                <span className="font-bold">{result.curriculum.name}</span> ({result.curriculum.code}) was created as <span className="font-bold capitalize">{result.curriculum.status}</span>
                {result.curriculum.cmo_number && <> under CMO {result.curriculum.cmo_number}{result.curriculum.cmo_series ? `, s. ${result.curriculum.cmo_series}` : ''}</>}, effective {result.curriculum.effective_school_year}.
              </p>
            </div>
          </div>
          <div className="px-4 pb-5 pt-4 sm:px-6">
          <dl className={`grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border text-[13px] ${result.reused_count ? 'sm:grid-cols-4' : 'sm:grid-cols-3'}`}>
            <div className="bg-white px-4 py-2.5"><dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Courses created</dt><dd className="text-lg font-bold tabular-nums text-emerald-800">{result.created_count}</dd></div>
            {result.reused_count > 0 && <div className="bg-white px-4 py-2.5"><dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Existing courses used</dt><dd className="text-lg font-bold tabular-nums text-primary">{result.reused_count}</dd></div>}
            <div className="bg-white px-4 py-2.5"><dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Terms</dt><dd className="text-lg font-bold tabular-nums">{result.totals.populated_groups}</dd></div>
            <div className="bg-white px-4 py-2.5"><dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Total units</dt><dd className="text-lg font-bold tabular-nums">{result.totals.calculated.tu}</dd></div>
          </dl>
          {result.confirmation && (
            <p className="mt-3 text-[13px] text-muted">
              Confirmed by {result.confirmation.user_name || 'Actor unavailable'} on {new Date(result.confirmation.confirmed_at).toLocaleString()}
              {result.changes ? `, with ${result.changes.filter((change) => !change.formatting).length} recorded changes from the document` : ''}.
            </p>
          )}
          {result.acknowledged && Object.keys(result.acknowledged).length > 0 && (
            <details className="mt-4 text-[13px]">
              <summary className="cursor-pointer font-bold text-text">Reasons recorded with this earlier import ({Object.keys(result.acknowledged).length})</summary>
              <ul className="mt-2 space-y-1.5">{Object.entries(result.acknowledged).map(([key, item]) => <li key={key} className="rounded-lg bg-parchment px-3 py-2"><span className="text-text">{item.message}</span><br /><span className="text-muted">Reason: {item.reason}</span></li>)}</ul>
            </details>
          )}
          <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
            <button type="button" onClick={() => navigate(`${curriculumBase}/${result.curriculum.id}`)} className={primaryButton}>Open curriculum <ArrowRight size={15} aria-hidden="true" /></button>
            <Link to={curriculumBase} className={quietButton}>Back to curriculum list</Link>
          </div>
          </div>
        </section>
      )}

      {openRow && draft && (
        <ImportRowDetailModal
          row={openRow}
          issues={visibleIssues.get(openRow.row_id) ?? []}
          bytes={bytes}
          classificationRules={step === 'configure' ? classificationRules : undefined}
          onClose={() => setOpenRowId(null)}
          onChange={changeRow}
        />
      )}
      {hoursRow && settings && step === 'configure' && (
        <ImportCourseHoursModal key={hoursRow.row_id} row={hoursRow} settings={settings} onClose={() => setHoursRowId(null)} onSave={changeRow} />
      )}
      {reviewOpen && draft && validated && validation && step === 'import' && (
        <ImportReviewModal draft={draft} validation={validation} programName={programText} onClose={() => setReviewOpen(false)} />
      )}
      {issuesOpen && draft && (
        <ImportIssuesModal
          status={issuesStatus}
          issues={validation?.issues ?? []}
          localIssues={problems.map((problem) => ({ key: `local:${problem.row_id}:${problem.field}`, message: problem.message, row_id: problem.row_id, field: problem.field }))}
          stale={!!validation && stale}
          checked={!!validation}
          actionFor={issueAction}
          onClose={() => setIssuesOpen(false)}
        />
      )}
      {details.open && draft && (
        <ImportCurriculumDetailsModal
          metadata={draft.metadata}
          detected={draft.detected}
          programs={programs}
          programLocked={user?.role === 'program_head'}
          canSelectProgram={(id) => officeCanManageProgram(id, user)}
          requireProgram={requiresProgram}
          code={{ text: codeText, tag: validated ? 'Checked' : proposedCode ? 'Proposed' : null, hint: codeHint }}
          issues={metadataIssues}
          focusField={details.focus}
          onChange={updateMetadata}
          notes={draft.notes}
          courseCodes={courseCodes}
          onNotesChange={updateNotes}
          unread={draft.unread}
          onUnreadChange={updateUnread}
          onClose={() => setDetails({ open: false, focus: null })}
        />
      )}
      {settings && (settingsOpen || !rulesReviewed) && (
        <ImportSettingsModal
          settings={settings}
          // Read against the curriculum being imported, so a curriculum without laboratories says so.
          draft={draft ? {
            lectureCourses: draft.rows.filter((row) => (row.lecture_units ?? 0) > 0).length,
            labCourses: draft.rows.filter((row) => (row.lab_units ?? 0) > 0).length,
            courseCodes: draft.rows.map((row) => row.code),
          } : null}
          onClose={closeSettings}
          onSaved={saveSettings}
          onContinue={!rulesReviewed && !importRestriction ? () => setRulesReviewed(true) : undefined}
          importRestriction={importRestriction}
        />
      )}
    </div>
  );
}
