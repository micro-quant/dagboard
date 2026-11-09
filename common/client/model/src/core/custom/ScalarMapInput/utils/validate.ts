import { t } from '../../../i18n/locale.ts';
import type { ScalarMap } from '../../../../dashboards/types/LatestWidgetConfig.ts';
import type { ParsedScalarMap } from '../ScalarMapInput.types.ts';
import { normalizeStringMap } from './normalize.ts';
import { parseAndValidateScalarMap } from './parse.ts';

/**
 * Walk the parsed entries and tag every duplicate key
 * (but don’t overwrite an existing keyError from parseAndValidateScalarMap).
 */
export function applyUniqueKeyErrors(
  entries: ParsedScalarMap
): ParsedScalarMap {
  // count occurrences
  const counts = entries.reduce<Record<string, number>>((acc, e) => {
    acc[e.key] = (acc[e.key] || 0) + 1;
    return acc;
  }, {});

  return entries.map((e) => {
    // only mark when >1 occurrence and no pre‑existing parse error
    if (counts[e.key]! > 1 && !e.keyError) {
      return { ...e, keyError: t('Duplicate key: give each entry a key of its own.') };
    }
    return e;
  });
}

/** Used externally to validate a ScalarMapInput */
export function scalarMapValidateUniqueKeys(
  value: ScalarMap
): string | undefined {
  const parsed = parseAndValidateScalarMap(normalizeStringMap(value));

  const withErrors = applyUniqueKeyErrors(parsed);

  return withErrors.find((e) => e.keyError)?.keyError ?? undefined;
}
