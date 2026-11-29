import { normalizeCode } from './normalize';
import type { ClassificationRule, ImportSettings } from './types';

export function matchingClassificationRule(code: string, rules: readonly ClassificationRule[]): ClassificationRule | undefined {
  const normalizedCode = normalizeCode(code);
  let match: ClassificationRule | undefined;

  for (const rule of rules) {
    if (rule.match_kind === 'exact') {
      if (normalizedCode === rule.match_value) return rule;
      continue;
    }
    if (rule.match_value && normalizedCode.startsWith(rule.match_value)
      && (!match || rule.match_value.length > match.match_value.length)) {
      match = rule;
    }
  }

  return match;
}

export function classificationOverlaps(rules: readonly ClassificationRule[]): ImportSettings['overlaps'] {
  const prefixes = rules.filter((rule) => rule.match_kind !== 'exact')
    .map((rule) => ({ ...rule, match_value: normalizeCode(rule.match_value) }));
  const overlaps: ImportSettings['overlaps'] = [];

  for (const specific of prefixes) {
    for (const broader of prefixes) {
      if (broader.match_value && specific.match_value.length > broader.match_value.length
        && specific.match_value.startsWith(broader.match_value) && specific.category !== broader.category) {
        overlaps.push({
          broader: broader.match_value,
          specific: specific.match_value,
          broader_category: broader.category,
          specific_category: specific.category,
        });
      }
    }
  }

  return overlaps;
}
