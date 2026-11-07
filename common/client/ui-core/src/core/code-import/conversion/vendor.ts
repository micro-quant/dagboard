// The AI vendor a conversion's code goes to, and the line on what the vendor gets of it: all of the
// code, or of a workbook or a CSV file, its layout and first rows only.
import { AI_VENDOR_NAMES } from '@microquant/contracts/assistant';
import { t } from '@microquant/model/core/i18n/locale';
import { useQuery } from '@tanstack/react-query';

import { useBackend } from '../../backend/BackendProvider.tsx';
import { isTable, isWorkbook } from './kinds.ts';

/** The vendor the user's key goes to, by its name, or undefined on a backend without the user's key. */
export function useVendorName(): string | undefined {
  const { assistantKey } = useBackend();
  // The edition's key form keeps the status under this key too
  const { data: status } = useQuery({
    queryKey: ['assistant-key'],
    queryFn: () => assistantKey!.status(),
    enabled: assistantKey !== undefined,
    staleTime: Infinity,
  });
  if (!assistantKey) return undefined;
  return status ? AI_VENDOR_NAMES[status.vendor] : t('The AI vendor');
}

/**
 * What the AI vendor gets of a conversion of the code file named, if any, by `vendor`'s name, or
 * the org's when undefined.
 */
export function vendorLine(
  vendor: string | undefined,
  code: string | undefined
) {
  if (vendor === undefined) {
    return t(
      "Your organization's AI provider gets your code, the data files the assistant reads, your prompt and the Logic Bricks' results."
    );
  }
  if (code !== undefined && isWorkbook(code)) {
    return t(
      "{vendor} gets the workbook's formulas and layout, its inputs, the first 10 rows of each table, your prompt and the first 10 rows of the Logic Bricks' results, with your key. The rest of its data stays in this browser.",
      { vendor }
    );
  }
  if (code !== undefined && isTable(code)) {
    return t(
      "{vendor} gets the CSV file's columns and first 10 rows, your prompt and the first 10 rows of the Logic Bricks' results, with your key. The rest of its data stays in this browser.",
      { vendor }
    );
  }
  return t(
    "{vendor} gets your code, the data files the assistant reads, your prompt and the Logic Bricks' results, with your key.",
    { vendor }
  );
}
