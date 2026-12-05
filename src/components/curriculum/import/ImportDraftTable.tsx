import { buttonClass } from '../../ui/buttonStyles';
import { useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import DataTable from '../../ui/DataTable';
import { useDataTable } from '../../ui/useDataTable';
import { TERM_LABELS } from '../../../lib/curriculumImport/normalize';
import { rowHasProblem, totalsDiffer, type GroupTotals } from '../../../lib/curriculumImport/draft';
import { HIGHLIGHT_CLASSES } from '../../../lib/curriculumImport/sheetNavigation';
import { FileText } from 'lucide-react';
import type { DraftRow, ExtractionFlag, ImportIssue, PlacementTerm } from '../../../lib/curriculumImport/types';

interface ImportDraftTableProps {
  rows: DraftRow[];
  group?: GroupTotals;
  issuesByRow: Map<string, ImportIssue[]>;
  onChange: (rowId: string, patch: Partial<DraftRow>) => void;
  onOpenRow: (rowId: string) => void;
  /** Names the table, e.g. by its term. */
  ariaLabel?: string;
}

type DraftTableRow = DraftRow & { issues: ImportIssue[] };

const fieldBase = 'h-8 rounded-md border bg-white px-2 text-[13px] text-text transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20';
const field = `${fieldBase} w-full`;
const ok = 'border-border hover:border-muted/50';
const bad = 'border-red-300 bg-red-50/60';
// Own width rule: the shared field is w-full, which lets unit boxes shrink to slivers in narrow tables.
const unitField = 'h-8 w-12 min-w-[3rem] shrink-0 rounded-md border bg-white px-0 text-center text-[13px] font-semibold tabular-nums text-text focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';

// Strong enough to read at a glance: red blocks the import, amber asks for a look. Distinct from the gold outline
// that "Show course" adds for a moment.
const ROW_TINT = {
  problem: 'bg-red-50 [&>td:first-child]:[box-shadow:inset_4px_0_0_#dc2626]',
  review: 'bg-amber-100/80 [&>td:first-child]:[box-shadow:inset_4px_0_0_#d97706]',
} as const;

/** Why the document's reading needs a look, in the reviewer's words. */
const FLAG_REASONS: Record<ExtractionFlag, string> = {
  suspicious_code: 'Code looks misread',
  ambiguous_units: 'Units were unclear in the document',
  blank_cell: 'A cell was blank in the document',
  credit_sum_mismatch: 'Units did not add up in the document',
  invalid_number: 'A number could not be read',
  unmapped_term: 'Term was not recognised',
  unmapped_year: 'Year was not recognised',
  malformed_row: 'Row was read with gaps',
  merged_cells: 'Read from merged cells',
  units_only: 'Only total units were printed; check the lecture/lab split',
};

/** Flags still worth a look: a corrected code settles a misread one. */
const openFlags = (row: DraftRow): ExtractionFlag[] => row.source.flags.filter((flag) => flag !== 'suspicious_code' || row.code === row.source.code);

// Red marks a blocking problem and amber marks a row to review.
const rowState = (row: DraftTableRow): 'problem' | 'review' | null => {
  if (rowHasProblem(row) || row.issues.some((issue) => issue.severity === 'error')) return 'problem';
  return row.issues.some((issue) => issue.severity === 'notice') || openFlags(row).length > 0 ? 'review' : null;
};

const creditValue = (value: string): number | null => (value.trim() === '' ? null : Number(value));

/** Edits the extracted courses in a term. */
export default function ImportDraftTable({ rows, group, issuesByRow, onChange, onOpenRow, ariaLabel = 'Course rows to review' }: ImportDraftTableProps) {
  // Carry issues on the row so edits that invalidate validation keep the active cell mounted.
  const data = useMemo(() => rows.map((row) => ({ ...row, issues: issuesByRow.get(row.row_id) ?? [] })), [rows, issuesByRow]);

  const columns = useMemo<ColumnDef<DraftTableRow>[]>(() => {
    return [
      {
        accessorKey: 'code',
        header: 'Course code',
        meta: { cellClassName: 'w-36' },
        cell: ({ row }) => (
          <div>
            {/* The row's tint shows its state; this says it for screen readers. */}
            {rowState(row.original) && <span className="sr-only">{rowState(row.original) === 'problem' ? 'Has values to fix. ' : 'Needs review. '}</span>}
            <div className="flex items-center gap-1">
              <input aria-label={`Code for ${row.original.row_id}`} value={row.original.code} onChange={(event) => onChange(row.original.row_id, { code: event.target.value })} className={`${fieldBase} w-[8.5rem] font-semibold ${row.original.code.trim() ? ok : bad}`} />
              <button type="button" onClick={() => onOpenRow(row.original.row_id)} aria-label={`Open ${row.original.code.trim() || row.original.row_id}`} title="Open course details" className={buttonClass({ variant: 'ghost', size: 'sm', iconOnly: true })}>
                <FileText size={15} aria-hidden="true" />
              </button>
            </div>
            {row.original.code !== row.original.source.code && <p className="mt-0.5 truncate text-[11px] text-muted" title={`Document: ${row.original.source.code}`}>Document: {row.original.source.code}</p>}
            {rowState(row.original) === 'review' && (() => {
              const flags = openFlags(row.original);
              const notice = row.original.issues.find((issue) => issue.severity === 'notice');
              const reason = flags.length > 0 ? FLAG_REASONS[flags[0]] : notice?.message;
              const suggestion = flags.includes('suspicious_code') && row.original.code_suggestion && row.original.code_suggestion !== row.original.code ? row.original.code_suggestion : null;
              return (
                <p className="mt-0.5 max-w-[8.5rem] text-[11px] font-semibold leading-snug text-amber-800" title={reason}>
                  <span className="block truncate">{reason}</span>
                  {suggestion && (
                    <button type="button" onClick={() => onChange(row.original.row_id, { code: suggestion })} className={buttonClass({ variant: 'warningTint', size: 'xs', className: 'mt-0.5' })}>
                      Use {suggestion}
                    </button>
                  )}
                </p>
              );
            })()}
          </div>
        ),
      },
      {
        accessorKey: 'title',
        header: 'Course title',
        cell: ({ row }) => (
          <div>
            <input aria-label={`Title for ${row.original.row_id}`} value={row.original.title} onChange={(event) => onChange(row.original.row_id, { title: event.target.value })} className={`${field} min-w-[14rem] ${row.original.title.trim() ? ok : bad}`} />
            {row.original.title !== row.original.source.title && <p className="mt-0.5 text-[11px] text-muted">Document: {row.original.source.title || 'blank'}</p>}
            {row.original.issues.filter((issue) => issue.severity === 'error').map((issue) => (
              <p key={issue.key} className="mt-0.5 text-[11px] font-semibold text-red-700">{issue.message}</p>
            ))}
          </div>
        ),
      },
      {
        id: 'placement',
        header: 'Year and term',
        enableSorting: false,
        cell: ({ row }) => {
          const { year_level: year, semester: term } = row.original;
          return (
            <div className="flex gap-1.5">
              <select aria-label={`Year for ${row.original.row_id}`} value={year ?? ''} onChange={(event) => onChange(row.original.row_id, { year_level: event.target.value ? Number(event.target.value) : null })} className={`${fieldBase} w-[5.75rem] shrink-0 ${year ? ok : bad}`}>
                <option value="">No year</option>
                {[1, 2, 3, 4].map((option) => <option key={option} value={option}>Year {option}</option>)}
              </select>
              <select aria-label={`Term for ${row.original.row_id}`} value={term ?? ''} onChange={(event) => onChange(row.original.row_id, { semester: event.target.value ? (Number(event.target.value) as PlacementTerm) : null })} className={`${fieldBase} w-[9.75rem] shrink-0 ${term ? ok : bad}`}>
                <option value="">No term</option>
                {([1, 2, 3] as const).map((option) => <option key={option} value={option}>{TERM_LABELS[option]}</option>)}
              </select>
            </div>
          );
        },
      },
      {
        id: 'units',
        header: () => <span title="Lecture + laboratory = total units">Units</span>,
        enableSorting: false,
        meta: { align: 'center' },
        cell: ({ row }) => {
          const { lecture_units: lec, lab_units: lab, total_units: tu, source } = row.original;
          const mismatch = lec !== null && lab !== null && tu !== null && lec + lab !== tu;
          const notes = (
            <>
              {mismatch && <p className="text-[11px] font-semibold text-red-700">Lec + lab is {(lec ?? 0) + (lab ?? 0)}</p>}
              {[lec, lab, tu].includes(null) && <p className="text-[11px] font-semibold text-red-700">Blank unit</p>}
              {(lec !== source.lec || lab !== source.lab || tu !== source.tu) && (
                <p className="text-[11px] text-muted">Document: {source.lec ?? '—'} / {source.lab ?? '—'} / {source.tu ?? '—'}</p>
              )}
            </>
          );
          const input = (key: 'lecture_units' | 'lab_units' | 'total_units', value: number | null, label: string) => (
            <input
              aria-label={`${label} for ${row.original.row_id}`}
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={value ?? ''}
              placeholder="—"
              onChange={(event) => onChange(row.original.row_id, { [key]: creditValue(event.target.value) })}
              className={`${unitField} ${value === null || (key === 'total_units' && mismatch) ? bad : ok}`}
            />
          );
          return (
            <div className="text-center">
              <div className="flex items-center justify-center gap-1">
                {input('lecture_units', lec, 'Lecture units')}
                <span aria-hidden="true" className="text-muted">+</span>
                {input('lab_units', lab, 'Laboratory units')}
                <span aria-hidden="true" className="text-muted">=</span>
                {input('total_units', tu, 'Total units')}
              </div>
              {notes}
            </div>
          );
        },
      },
      {
        id: 'prerequisites',
        header: 'Prerequisites',
        enableSorting: false,
        cell: ({ row }) => {
          const { prerequisites, row_id: rowId, source } = row.original;
          return (
            <div>
              <textarea aria-label={`Prerequisites for ${rowId}`} value={prerequisites ?? ''} placeholder="None" rows={1} maxLength={1000} onChange={(event) => onChange(rowId, { prerequisites: event.target.value || null })} className={`${field} min-w-[8rem] resize-y py-1.5 ${ok}`} />
              {(prerequisites ?? '') !== (source.prerequisites ?? '') && <p className="mt-0.5 text-[11px] text-muted">Document: {source.prerequisites || 'none'}</p>}
            </div>
          );
        },
      },
    ];
  }, [onChange, onOpenRow]);

  const table = useDataTable({ data, columns, pageSize: false, getRowId: (row) => row.row_id, enableSorting: false });
  const differs = group && totalsDiffer(group);

  return (
    <>
      <DataTable
        table={table}
        variant="embedded"
        density="compact"
        showPagination={false}
        scrollClassName="overflow-x-auto"
        scrollAriaLabel={`${ariaLabel}, scrollable`}
        totalLabel="courses"
        ariaLabel={ariaLabel}
        emptyTitle={group ? 'No courses in this term.' : 'No courses here.'}
        emptyDescription={group ? 'The document lists this term, or its last course was moved.' : 'Change the filter to see more courses.'}
        getRowAttributes={(row) => ({ 'data-row-id': row.row_id })}
        rowClassName={(row) => {
          const state = rowState(row);
          return `${HIGHLIGHT_CLASSES} ${state ? ROW_TINT[state] : ''}`;
        }}
      />
      {group && rows.length > 0 && (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-border bg-parchment/40 px-3 py-2 text-xs tabular-nums text-text">
          <span className="font-semibold">Total credits</span>
          <span>Lec {group.calculated.lec} · Lab {group.calculated.lab} · Total {group.calculated.tu}</span>
          {group.reported
            ? <span className={`rounded px-1.5 py-px ${differs ? 'bg-accent/15 font-semibold text-[#7a5410]' : 'text-muted'}`}>printed {group.reported.lec ?? '?'} / {group.reported.lab ?? '?'} / {group.reported.tu ?? '?'}{differs ? ', differs' : ''}</span>
            : <span className="text-muted">no printed total</span>}
        </div>
      )}
    </>
  );
}
