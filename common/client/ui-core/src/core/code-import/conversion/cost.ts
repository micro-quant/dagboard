// What a conversion may cost with the user's own AI key, as the confirmation before it runs says.
// The panel loads it only as a conversion starts, so it stays out of the app's first load.
import {
  CODE_IMPORT_CONFIRM_ABOVE,
  type CodeImport,
  type CodeImportEstimate,
} from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import type { Convertible } from './picked.ts';
import { codeRequest } from './request.ts';

/** A cost in US dollars, to the cent. */
const dollars = (cost: number) => `$${cost.toFixed(2)}`;

/**
 * The estimate's range when its top is above what a conversion runs without asking, else
 * undefined: most conversions cost little, so only a dear one is confirmed.
 */
export function dearRange(
  estimate: CodeImportEstimate | undefined
): { low: number; high: number } | undefined {
  const high = estimate?.high;
  if (high === undefined || !(high > CODE_IMPORT_CONFIRM_ABOVE))
    return undefined;
  return { low: Math.min(estimate?.low ?? 0, high), high };
}

/** What the confirmation says of the cost. */
export const costQuestion = ({ low, high }: { low: number; high: number }) =>
  t(
    'Converting this with your AI key may cost about {low} to {high}. A conversion that goes smoothly costs near the lower figure, and one stops at your spend limit.',
    { low: dollars(low), high: dollars(high) }
  );

/**
 * What converting the picked code may cost with the user's own AI key, before it runs. A repo's
 * conversion, a backend that doesn't estimate and an estimate that fails all give none, and the
 * conversion then runs as it would without one.
 */
export async function estimatePicked(
  codeImport: CodeImport,
  picked: Convertible,
  org: string | undefined,
  signal?: AbortSignal
): Promise<CodeImportEstimate | undefined> {
  if (picked.code === null || !codeImport.estimate) return undefined;
  try {
    return await codeImport.estimate(
      await codeRequest(picked, picked.code, org),
      signal
    );
  } catch {
    return undefined;
  }
}

/**
 * What the confirmation says, when converting the picked code may cost more than a conversion runs
 * without asking.
 */
export async function dearCost(
  codeImport: CodeImport,
  picked: Convertible,
  org: string | undefined,
  signal?: AbortSignal
): Promise<string | undefined> {
  const range = dearRange(
    await estimatePicked(codeImport, picked, org, signal)
  );
  return range && costQuestion(range);
}
