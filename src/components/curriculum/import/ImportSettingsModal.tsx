import { buttonClass } from '../../ui/buttonStyles';
import { useMemo, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import Modal from '../../ui/Modal';
import { apiErrorMessage, apiFieldErrors } from '../../../lib/apiError';
import { useToast } from '../../../context/ToastContext';
import { curriculumImportService } from '../../../services/curriculum/curriculumImportService';
import { classificationOverlaps } from '../../../lib/curriculumImport/classification';
import { normalizeCode } from '../../../lib/curriculumImport/normalize';
import type { ClassificationMatchKind, ClassificationRule, ImportSettings } from '../../../lib/curriculumImport/types';
import { TABLE_HEAD } from '../../ui/tableStyles';
import { ModalButton } from '../../ui/ModalForm';

/** Lecture and laboratory units in the draft being imported, so the rates can be read against it. */
export interface DraftUnitSummary {
  lectureCourses: number;
  labCourses: number;
}

interface ImportSettingsModalProps {
  settings: ImportSettings;
  /** The curriculum being imported, when there is one. */
  draft?: DraftUnitSummary | null;
  onClose: () => void;
  onSaved: (settings: ImportSettings) => void;
  /** Continue the import when the user accepts the existing settings. */
  onContinue?: () => void;
  importRestriction?: string;
}

type DraftRule = ClassificationRule & { key: string };

const control = 'h-9 rounded-lg border border-border bg-white px-2.5 text-[13px] text-text focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:bg-parchment disabled:text-muted';
const matchLength: Record<ClassificationMatchKind, number> = { prefix: 64, exact: 255 };

const hoursLabel = (minutes: number) => {
  if (!Number.isFinite(minutes) || minutes < 0) return '—';
  if (minutes === 0) return '0 hours';
  const hours = minutes / 60;
  const text = hours.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return `${text} hour${hours === 1 ? '' : 's'}`;
};

const formatHours = (hours: number) => hours.toLocaleString('en-US', { maximumFractionDigits: 2, useGrouping: false });

/** Rates are entered in hours per unit and stored in minutes. Blank or non-numeric text becomes NaN. */
const toMinutes = (hoursText: string) => (hoursText.trim() === '' ? Number.NaN : Number(hoursText) * 60);

let nextKey = 0;
const withKey = (rule: ClassificationRule): DraftRule => ({
  ...rule,
  match_kind: rule.match_kind ?? 'prefix',
  key: rule.id ? `saved-${rule.id}` : `new-${nextKey++}`,
});

export default function ImportSettingsModal({ settings, draft = null, onClose, onSaved, onContinue, importRestriction }: ImportSettingsModalProps) {
  const { confirm } = useToast();
  const [lectureHours, setLectureHours] = useState(() => formatHours(settings.lecture_minutes_per_unit / 60));
  const [laboratoryHours, setLaboratoryHours] = useState(() => formatHours(settings.laboratory_minutes_per_unit / 60));
  const lecture = toMinutes(lectureHours);
  const laboratory = toMinutes(laboratoryHours);
  const [rules, setRules] = useState<DraftRule[]>(() => settings.rules.map(withKey));
  const [acknowledgeOverlaps, setAcknowledgeOverlaps] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const valueInputs = useRef(new Map<string, HTMLInputElement>());
  const readOnly = !settings.can_manage;
  const step = settings.slot_minutes;

  // Mirrors the server's rule normalization so duplicates show before saving.
  const ruleErrors = useMemo(() => {
    const errors = new Map<string, string>();
    const seen = new Map<string, number>();
    rules.forEach((rule, index) => {
      const value = normalizeCode(rule.match_value);
      if (!value) {
        errors.set(rule.key, rule.match_kind === 'exact' ? 'Enter the complete course code.' : 'Enter a prefix.');
        return;
      }
      if ([...value].length > matchLength[rule.match_kind]) {
        errors.set(rule.key, `Use ${matchLength[rule.match_kind]} characters or fewer.`);
        return;
      }
      const identity = `${rule.match_kind}:${value}`;
      const first = seen.get(identity);
      if (first !== undefined) errors.set(rule.key, `Same as rule ${first + 1}.`);
      else seen.set(identity, index);
    });
    return errors;
  }, [rules]);
  const overlaps = useMemo(() => classificationOverlaps(rules.filter((rule) => !ruleErrors.has(rule.key))), [rules, ruleErrors]);
  const needsConfirmation = overlaps.length > 0 || Boolean(serverErrors.acknowledge_overlaps);

  const stepHours = formatHours(step / 60);
  const maxHours = formatHours(settings.max_minutes_per_unit / 60);
  const rateError = (minutes: number) => {
    if (!Number.isFinite(minutes) || minutes < 0 || minutes > settings.max_minutes_per_unit) return `Use 0 to ${maxHours} hours.`;
    const slots = minutes / step;
    if (Math.abs(slots - Math.round(slots)) > 1e-9) return `Use steps of ${stepHours} hour.`;
    return null;
  };
  const lectureError = rateError(lecture) ?? serverErrors.lecture_minutes_per_unit ?? null;
  const laboratoryError = rateError(laboratory) ?? serverErrors.laboratory_minutes_per_unit ?? null;
  const blocked = ruleErrors.size > 0 || rateError(lecture) !== null || rateError(laboratory) !== null;
  const changed = lecture !== settings.lecture_minutes_per_unit || laboratory !== settings.laboratory_minutes_per_unit
    || rules.length !== settings.rules.length || rules.some((rule, index) => {
      const saved = settings.rules[index];
      return rule.match_kind !== (saved.match_kind ?? 'prefix') || normalizeCode(rule.match_value) !== normalizeCode(saved.match_value)
        || rule.category !== saved.category;
    });
  const continueWithoutSaving = Boolean(onContinue) && (readOnly || !changed);

  const updateRule = (key: string, patch: Partial<ClassificationRule>) => {
    setRules((current) => current.map((rule) => (rule.key === key ? { ...rule, ...patch } : rule)));
    setAcknowledgeOverlaps(false);
    setServerErrors({});
  };

  const addRule = () => {
    const rule = withKey({ match_kind: 'prefix', match_value: '', category: 'major' });
    setRules((current) => [...current, rule]);
    window.setTimeout(() => valueInputs.current.get(rule.key)?.focus(), 0);
  };

  const removeRule = async (rule: DraftRule) => {
    if (rule.id !== undefined) {
      const label = normalizeCode(rule.match_value) || 'this rule';
      const kind = rule.match_kind === 'exact' ? 'exact-code' : 'prefix';
      const confirmed = await confirm({
        title: 'Delete classification rule?',
        message: `Save settings to remove the ${kind} rule for "${label}".`,
        confirmLabel: 'Delete rule',
        variant: 'danger',
      });
      if (!confirmed) return;
    }
    setRules((current) => current.filter((candidate) => candidate.key !== rule.key));
    setAcknowledgeOverlaps(false);
    setServerErrors({});
  };

  const save = async () => {
    if (blocked || saving || (needsConfirmation && !acknowledgeOverlaps)) return;
    setSaving(true);
    setServerErrors({});
    setMessage(null);
    try {
      const saved = await curriculumImportService.updateSettings({
        expected_revision: settings.revision,
        lecture_minutes_per_unit: Math.round(lecture),
        laboratory_minutes_per_unit: Math.round(laboratory),
        rules: rules.map(({ match_kind, match_value, category }) => ({ match_kind, match_value, category })),
        acknowledge_overlaps: acknowledgeOverlaps,
      });
      onSaved(saved);
    } catch (error) {
      const fieldErrors = apiFieldErrors(error);
      setServerErrors(fieldErrors);
      // Field errors are shown beside their rule or rate; the banner only points to them.
      setMessage(Object.keys(fieldErrors).length > 0 ? 'Check the highlighted fields.' : apiErrorMessage(error, 'The settings could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  /**
   * What the rate means for the curriculum being imported: unused when it has no such units, and a warning when 0
   * would leave its courses without that class time.
   */
  const draftNote = (label: string, minutes: number, courses: number | undefined) => {
    if (courses === undefined) return null;
    const kind = label.toLowerCase();
    if (courses === 0) {
      return { tone: 'info' as const, text: `This curriculum has no ${kind} units, so this rate does not affect it.${minutes > 0 && kind === 'laboratory' ? ' Set 0 if the department has no laboratories.' : ''}` };
    }
    if (minutes === 0) {
      return { tone: 'warning' as const, text: `${courses} ${courses === 1 ? 'course' : 'courses'} in this curriculum ${courses === 1 ? 'has' : 'have'} ${kind} units. At 0 hours their ${kind} is not scheduled.` };
    }
    return null;
  };

  const conversion = (id: 'lecture_minutes_per_unit' | 'laboratory_minutes_per_unit', label: string, value: string, setValue: (value: string) => void, error: string | null, note: ReturnType<typeof draftNote>) => (
    <div className="rounded-xl border border-border bg-white p-4">
      <label htmlFor={id} className="block text-[13px] font-bold text-text">{label}</label>
      <p className="text-xs text-muted">Hours per unit</p>
      <div className="mt-2 flex items-center gap-3">
        <div className={`flex h-10 items-center rounded-lg border bg-white focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 ${error ? 'border-red-300' : 'border-border'}`}>
          <input
            id={id}
            type="number"
            inputMode="decimal"
            min={0}
            max={settings.max_minutes_per_unit / 60}
            step={step / 60}
            value={value}
            disabled={readOnly || saving}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(event) => setValue(event.target.value)}
            className="h-full w-16 rounded-l-lg bg-transparent pl-3 text-[15px] font-bold tabular-nums text-text focus:outline-none disabled:cursor-not-allowed disabled:text-muted [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
          <span className="pr-3 text-xs text-muted">hr</span>
        </div>
      </div>
      {error
        ? <p id={`${id}-error`} className="mt-2 text-xs font-semibold text-red-700">{error}</p>
        : <p className="mt-2 text-xs text-muted">{toMinutes(value) === 0 ? `0 hours: the ${label.toLowerCase()} of imported courses is not scheduled.` : "Recorded with each imported course. Scheduling uses the course's Total Hours."}</p>}
      {note && (
        <p className={`mt-2 rounded-md px-2 py-1.5 text-xs ${note.tone === 'warning' ? 'bg-accent/10 font-semibold text-stage-warnText' : 'bg-parchment text-text'}`} data-testid={`${id}-draft-note`}>
          {note.text}
        </p>
      )}
    </div>
  );

  const exampleLecture = Number.isFinite(lecture) ? 2 * lecture : 0;
  const exampleLab = Number.isFinite(laboratory) ? laboratory : 0;

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={onContinue || importRestriction ? 'Review classification rules' : 'Curriculum import settings'}
      description={onContinue ? 'Review the department’s Major and Minor rules before uploading the curriculum file.' : 'Classification defaults for new courses and credit-to-time conversion for curriculum imports.'}
      size="lg"
      busy={saving}
      footer={(
        <>
          {!readOnly && blocked && <p className="mr-auto text-xs font-semibold text-red-700" role="status">Fix the highlighted fields to save.</p>}
          <ModalButton onClick={onClose} disabled={saving}>
            {readOnly && !onContinue ? 'Close' : 'Cancel'}
          </ModalButton>
          {continueWithoutSaving ? (
            <ModalButton variant="primary" onClick={onContinue}>Continue to import</ModalButton>
          ) : !readOnly && (
            <ModalButton variant="primary" onClick={() => void save()} disabled={saving || blocked || (needsConfirmation && !acknowledgeOverlaps)}>
              {saving ? 'Saving…' : onContinue ? 'Save and continue' : 'Save settings'}
            </ModalButton>
          )}
        </>
      )}
    >
      <div className="space-y-6 px-4 py-5 sm:px-5">
        {importRestriction && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">{importRestriction}</p>}
        {readOnly && <p className="rounded-lg border border-border bg-white px-3 py-2 text-[13px] text-text">Only the department Secretary or a Program Head can change these settings.</p>}
        {message && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-800">{message}</p>}

        <section aria-labelledby="rules-heading">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h3 id="rules-heading" className="text-[15px] font-semibold text-text">
                Classification rules <span className="font-sans text-[13px] font-normal text-muted tabular-nums">{rules.length}</span>
              </h3>
              <p className="mt-0.5 text-[13px] text-muted">
                Use rules to classify courses as Major or Minor.
                Use Prefix for courses with codes that start the same way (IT matches IT 101, IT 102, and IT 103).
                Use Exact for one course code (IT 101 matches only IT 101).
                Exact matches take priority. If more than one Prefix matches, the longest one wins.
              </p>
            </div>
            {!readOnly && (
              <button type="button" onClick={addRule} disabled={saving} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-primary bg-white px-3 text-[13px] font-bold text-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50">
                <Plus size={15} aria-hidden="true" /> Add rule
              </button>
            )}
          </div>

          <div className="mt-3 max-h-[19rem] overflow-auto rounded-xl border border-border bg-white">
            <table className="w-full min-w-[24rem] text-[13px]">
              <thead className={`sticky top-0 z-10 ${TABLE_HEAD}`}>
                <tr>
                  <th scope="col" className="w-28 px-3 py-2">Match type</th>
                  <th scope="col" className="px-3 py-2">Code or prefix</th>
                  <th scope="col" className="w-28 px-3 py-2">Classification</th>
                  <th scope="col" className="w-12 px-3 py-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {rules.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-[13px] text-muted">
                      No rules yet. Add a rule to classify matching courses automatically.
                    </td>
                  </tr>
                )}
                {rules.map((rule, index) => {
                  const error = ruleErrors.get(rule.key) ?? serverErrors[`rules.${index}.match_value`] ?? null;
                  const matchTypeError = serverErrors[`rules.${index}.match_kind`];
                  const codeLabel = rule.match_kind === 'exact' ? 'Course code' : 'Prefix';
                  return (
                    <tr key={rule.key} className="border-t border-gray-100 align-top">
                      <td className="px-3 py-2">
                        <select
                          aria-label={`Match type for rule ${index + 1}`}
                          aria-invalid={matchTypeError ? true : undefined}
                          value={rule.match_kind}
                          disabled={readOnly || saving}
                          onChange={(event) => updateRule(rule.key, { match_kind: event.target.value as ClassificationMatchKind, sample_matches: undefined })}
                          className={`${control} w-full`}
                        >
                          <option value="prefix">Prefix</option>
                          <option value="exact">Exact</option>
                        </select>
                        {matchTypeError && <p className="mt-1 text-xs font-semibold text-red-700">{matchTypeError}</p>}
                      </td>
                      <td className="px-3 py-2">
                        <input
                          ref={(element) => { if (element) valueInputs.current.set(rule.key, element); else valueInputs.current.delete(rule.key); }}
                          aria-label={`${codeLabel} for rule ${index + 1}`}
                          aria-invalid={error ? true : undefined}
                          value={rule.match_value}
                          disabled={readOnly || saving}
                          maxLength={matchLength[rule.match_kind]}
                          placeholder={rule.match_kind === 'exact' ? 'e.g. IT 101' : 'e.g. IT'}
                          onChange={(event) => updateRule(rule.key, { match_value: event.target.value, sample_matches: undefined })}
                          className={`${control} w-full font-semibold uppercase placeholder:font-normal placeholder:normal-case ${error ? 'border-red-300 bg-red-50/60' : ''}`}
                        />
                        {error
                          ? <p className="mt-1 text-xs font-semibold text-red-700">{error}</p>
                          : rule.sample_matches && rule.sample_matches.length > 0 && <p className="mt-1 truncate text-xs text-muted">Matches {rule.sample_matches.join(', ')}</p>}
                      </td>
                      <td className="px-3 py-2">
                        <select aria-label={`Classification for rule ${index + 1}`} value={rule.category} disabled={readOnly || saving} onChange={(event) => updateRule(rule.key, { category: event.target.value as ClassificationRule['category'] })} className={`${control} w-full`}>
                          <option value="major">Major</option>
                          <option value="minor">Minor</option>
                        </select>
                      </td>
                      <td className="px-3 py-2 text-right">
                        {!readOnly && (
                          <button type="button" disabled={saving} onClick={() => void removeRule(rule)} aria-label={`Delete rule ${index + 1}${rule.match_value ? `, ${normalizeCode(rule.match_value)}` : ''}`} title="Delete rule" className={buttonClass({ variant: 'dangerTint', size: 'md', iconOnly: true })}>
                            <Trash2 size={15} aria-hidden="true" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {overlaps.length > 0 && (
            <div className="mt-3 rounded-lg border border-accent/40 bg-accent/[0.07] px-3 py-2 text-xs text-text">
              <p className="font-bold">Overlapping prefixes</p>
              <ul className="mt-0.5 list-disc pl-4">
                {overlaps.map((overlap) => <li key={JSON.stringify([overlap.broader, overlap.specific])}>{overlap.specific} is {overlap.specific_category}, overriding prefix {overlap.broader} ({overlap.broader_category})</li>)}
              </ul>
            </div>
          )}
          {!readOnly && !continueWithoutSaving && needsConfirmation && (
            <label className="mt-3 flex items-start gap-2 text-xs text-text">
              <input type="checkbox" checked={acknowledgeOverlaps} disabled={saving} onChange={(event) => setAcknowledgeOverlaps(event.target.checked)} className="mt-0.5 h-4 w-4 accent-primary" />
              <span>{serverErrors.acknowledge_overlaps ?? 'I confirm the longer prefixes above intentionally override shorter ones.'}</span>
            </label>
          )}
        </section>

        <section aria-labelledby="conversion-heading">
          <h3 id="conversion-heading" className="text-[15px] font-semibold text-text">Credit-to-time conversion</h3>
          <p className="mt-0.5 text-[13px] text-muted">How many hours of class each credit unit becomes in future imports.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {conversion('lecture_minutes_per_unit', 'Lecture', lectureHours, setLectureHours, lectureError, draftNote('Lecture', lecture, draft?.lectureCourses))}
            {conversion('laboratory_minutes_per_unit', 'Laboratory', laboratoryHours, setLaboratoryHours, laboratoryError, draftNote('Laboratory', laboratory, draft?.labCourses))}
          </div>
          <p className="mt-2 text-xs text-muted tabular-nums">
            Example: 2 lecture + 1 lab unit = {hoursLabel(exampleLecture)} + {hoursLabel(exampleLab)} = {hoursLabel(exampleLecture + exampleLab)} a week.
          </p>
        </section>
      </div>
    </Modal>
  );
}
