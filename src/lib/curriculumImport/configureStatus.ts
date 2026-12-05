import type { ClassificationRule, DraftRow, ImportIssue } from './types';

export type ConfigureStatus = 'invalid' | 'needs_category' | 'override' | 'manual' | 'rule';

export const CONFIGURE_STATUS_LABELS: Record<ConfigureStatus, string> = {
  invalid: 'Has errors',
  needs_category: 'Needs category',
  override: 'Override',
  manual: 'Set manually',
  rule: 'By rule',
};

/** The draft category follows the current rules. Server errors are shown while the last check is current. */
export const configureStatus = (row: DraftRow, rule?: ClassificationRule, issues?: readonly ImportIssue[]): ConfigureStatus => {
  if (issues?.some((issue) => issue.severity === 'error' && issue.code !== 'unclassified')) return 'invalid';
  if (row.category === null) return rule ? 'rule' : 'needs_category';
  return rule && rule.category !== row.category ? 'override' : 'manual';
};
