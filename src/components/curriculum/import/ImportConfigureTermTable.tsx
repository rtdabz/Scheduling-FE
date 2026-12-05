import { Clock3, Pencil } from 'lucide-react';
import CourseCategoryBadge from '../CourseCategoryBadge';
import { COURSE_CATEGORY_LABELS } from '../courseCategoryStyles';
import { HIGHLIGHT_CLASSES } from '../../../lib/curriculumImport/sheetNavigation';
import { CONFIGURE_STATUS_LABELS, configureStatus, type ConfigureStatus } from '../../../lib/curriculumImport/configureStatus';
import type { ClassificationRule, DraftRow, ImportIssue, ImportSettings, ResolvedRow } from '../../../lib/curriculumImport/types';
import { buttonClass } from '../../ui/buttonStyles';
import { TABLE_HEAD, TABLE_HEAD_ROW } from '../../ui/tableStyles';

interface ImportConfigureTermTableProps {
  headingId: string;
  rows: DraftRow[];
  showPlacement: boolean;
  issuesByRow: Map<string, ImportIssue[]>;
  resolved: Map<string, ResolvedRow>;
  rulesByRow: ReadonlyMap<string, ClassificationRule | undefined>;
  settings: ImportSettings | null;
  selected: Set<string>;
  onToggleSelected: (rowIds: string[], selected: boolean) => void;
  onOpenRow: (rowId: string) => void;
  /** Opens Edit Hours per Unit for a course; without it the hours are shown read-only. */
  onEditHours?: (rowId: string) => void;
}

const STATUS_TONE: Record<ConfigureStatus, string> = {
  invalid: 'font-bold text-red-700',
  needs_category: 'font-bold text-[#7a5410]',
  override: 'font-semibold text-primary',
  manual: 'font-semibold text-primary',
  rule: 'text-emerald-800',
};

const hours = (minutes: number) => `${(minutes / 60).toLocaleString(undefined, { maximumFractionDigits: 2 })} h`;

const statusText = (status: ConfigureStatus, rule?: ClassificationRule) => {
  if (status === 'rule' && rule) return `By rule · ${rule.match_kind === 'exact' ? 'Exact code ' : ''}${rule.match_value}`;
  if (status === 'override' && rule) return `Overrides ${COURSE_CATEGORY_LABELS[rule.category]} rule`;
  return CONFIGURE_STATUS_LABELS[status];
};

function CourseRow({ row, showPlacement, issues, resolvedRow, rule, settings, isSelected, onToggleSelected, onOpen, onEditHours }: {
  row: DraftRow;
  showPlacement: boolean;
  issues: ImportIssue[];
  resolvedRow: ResolvedRow | undefined;
  rule: ClassificationRule | undefined;
  settings: ImportSettings | null;
  isSelected: boolean;
  onToggleSelected: (rowIds: string[], selected: boolean) => void;
  onOpen: () => void;
  onEditHours?: () => void;
}) {
  const id = row.row_id;
  const code = row.code.trim() || id;
  const status = configureStatus(row, rule, issues);
  const effective = row.category ?? rule?.category ?? null;
  const catalog = resolvedRow?.catalog;
  const errorIssues = issues.filter((issue) => issue.severity === 'error');
  const errors = errorIssues.length;
  // The category line already explains a missing classification; other findings are spelled out under the course.
  const otherErrors = errorIssues.filter((issue) => issue.code !== 'unclassified');
  // A rate set for this course replaces the department rate for that component.
  const customHours = row.lecture_minutes_per_unit != null || row.laboratory_minutes_per_unit != null;
  const lecture = (row.lecture_units ?? 0) * (row.lecture_minutes_per_unit ?? settings?.lecture_minutes_per_unit ?? 0);
  const lab = (row.lab_units ?? 0) * (row.laboratory_minutes_per_unit ?? settings?.laboratory_minutes_per_unit ?? 0);

  return (
    <tr data-row-id={id} className={`${HIGHLIGHT_CLASSES} border-t border-border/70 align-top max-sm:grid max-sm:grid-cols-[2rem_minmax(0,1fr)_8.75rem] ${errors > 0 ? 'bg-red-50/60 [&>td:first-child]:[box-shadow:inset_3px_0_0_#ef4444]' : isSelected ? 'bg-primary/[0.04]' : 'hover:bg-parchment/40'}`}>
      <td className="py-2 pl-2.5 pr-0">
        <input type="checkbox" aria-label={`Select ${code}`} checked={isSelected} onChange={(event) => onToggleSelected([id], event.target.checked)} className="mt-1 h-4 w-4 accent-primary" />
      </td>
      <td className="py-1.5 pl-1.5 pr-2 leading-snug">
        <span className="text-[13px] font-bold text-text">{code}</span>
        <span className="block truncate text-xs text-muted" title={row.title}>{row.title}</span>
        {showPlacement && <span className="block text-[11px] font-semibold text-red-700">No valid year or term</span>}
        {otherErrors.map((issue) => <span key={issue.key} className="block text-[11px] font-semibold leading-snug text-red-700">{issue.message}</span>)}
        {/* A new course is the default; only reuse of a catalog course, or a conflict with one, is called out. */}
        {catalog && catalog.action !== 'create' && (
          <span className={`block text-[11px] font-semibold ${catalog.action === 'blocked' ? 'text-red-700' : 'text-primary'}`}>
            {catalog.action === 'reuse' ? 'Uses existing course' : 'Conflicts with existing'}
          </span>
        )}
      </td>
      <td className="py-1.5 pr-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {effective && <CourseCategoryBadge category={effective} />}
          <button type="button" data-edit-course onClick={onOpen} aria-label={`Edit course ${code}`} aria-haspopup="dialog" className={buttonClass({ variant: 'accentSoft', size: 'xs' })}>
            <Pencil size={12} aria-hidden="true" /> Edit
          </button>
        </div>
        <span className={`mt-0.5 block text-[11px] ${errors > 0 && status === 'needs_category' ? 'font-bold text-red-700' : STATUS_TONE[status]}`}>
          {statusText(status, rule)}
        </span>
      </td>
      <td className="py-1.5 pr-2.5 text-right tabular-nums max-sm:col-start-2 max-sm:flex max-sm:items-baseline max-sm:gap-1.5 max-sm:pl-1.5 max-sm:pt-0 max-sm:text-left">
        {settings ? (() => {
          const content = (
            <>
              <span className="flex items-center justify-end gap-1 text-[13px] font-bold text-text max-sm:justify-start">
                {(onEditHours || customHours) && <Pencil size={10} className="shrink-0 text-primary" aria-hidden="true" />}
                {hours(lecture + lab)}
              </span>
              <span className={`block text-[11px] ${customHours ? 'font-semibold text-primary' : 'text-muted'}`} title={`${hours(lecture)} lecture, ${hours(lab)} laboratory`}>
                <span aria-hidden="true">{customHours ? 'Custom · ' : ''}{lecture / 60}+{lab / 60}</span>
                <span className="sr-only">{hours(lecture)} lec, {hours(lab)} lab{customHours ? ', custom hours per unit' : ''}</span>
              </span>
            </>
          );
          return onEditHours ? (
            <button
              type="button"
              onClick={onEditHours}
              aria-label={`Edit hours per unit for ${code}: ${hours(lecture + lab)} a week${customHours ? ', custom' : ''}`}
              title="Edit hours per unit"
              className="-mr-1 block w-[calc(100%+0.25rem)] rounded-md px-1 py-0.5 text-right hover:bg-primary/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:w-auto max-sm:text-left"
            >
              {content}
            </button>
          ) : content;
        })() : <span className="text-[11px] text-muted">—</span>}
      </td>
    </tr>
  );
}

/**
 * Configure's term table: what each course is saved as. The category shows the department rule's answer until the
 * reviewer picks one, and a picked category is marked as set by hand; validation never replaces it.
 */
export default function ImportConfigureTermTable({ headingId, rows, showPlacement, issuesByRow, resolved, rulesByRow, settings, selected, onToggleSelected, onOpenRow, onEditHours }: ImportConfigureTermTableProps) {
  return (
    // Below the sm breakpoint each row wraps onto two lines (hours under the course), so a phone needs no sideways scrolling.
    <div className="sm:overflow-x-auto">
      <table className="w-full table-fixed text-[13px] max-sm:block sm:min-w-[24rem]" aria-labelledby={headingId}>
        <colgroup>
          <col className="w-8" />
          <col />
          <col className="w-[8.75rem]" />
          <col className="w-[5.5rem]" />
        </colgroup>
        <thead className="max-sm:sr-only">
          <tr className={`${TABLE_HEAD} ${TABLE_HEAD_ROW}`}>
            <th scope="col" className="py-1.5 pl-2.5 pr-0"><span className="sr-only">Select</span></th>
            <th scope="col" className="py-1.5 pl-1.5 pr-2">Course</th>
            <th scope="col" className="py-1.5 pr-2">Category</th>
            <th scope="col" className="py-1.5 pr-2.5 text-right" title="Select a course’s weekly hours to edit its hours per unit.">
              <span className="inline-flex items-center gap-1"><Clock3 size={11} aria-hidden="true" />Hrs/wk</span>
            </th>
          </tr>
        </thead>
        <tbody className="max-sm:block">
          {rows.length === 0 ? (
            <tr className="border-t border-border/70 max-sm:block"><td colSpan={4} className="px-3 py-3 text-center text-muted max-sm:block">No courses in this term.</td></tr>
          ) : rows.map((row) => (
            <CourseRow
              key={row.row_id}
              row={row}
              showPlacement={showPlacement}
              issues={issuesByRow.get(row.row_id) ?? []}
              resolvedRow={resolved.get(row.row_id)}
              rule={rulesByRow.get(row.row_id)}
              settings={settings}
              isSelected={selected.has(row.row_id)}
              onToggleSelected={onToggleSelected}
              onOpen={() => onOpenRow(row.row_id)}
              onEditHours={onEditHours ? () => onEditHours(row.row_id) : undefined}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}
