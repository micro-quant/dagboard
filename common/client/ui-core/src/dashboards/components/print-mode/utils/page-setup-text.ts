import type { DashboardSettingsReport } from '@microquant/model/dashboards/types/DashboardWrapper';

/** A header or footer of the report's Page Setup: its left, center and right texts. */
export type PageSetupFields = DashboardSettingsReport['header'];

/** Whether a header or footer of the Page Setup has any text, and so prints. */
export function hasFields(fields: PageSetupFields | undefined): boolean {
  return (
    fields !== undefined &&
    [fields.left, fields.center, fields.right].some(
      (text) => (text ?? '').trim() !== ''
    )
  );
}

// A letter of a script written from right to left: Hebrew, Arabic, Syriac, Thaana, N'Ko and
// Samaritan, and the Hebrew and Arabic presentation forms
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

/**
 * `text` set apart from the text around it, as the browser lays it out, when it has a letter
 * written from right to left: between Unicode's first-strong isolate and pop directional isolate,
 * which take its direction from its first letter and keep it in its place. Without them, the
 * digits and punctuation after an Arabic or Hebrew name, such as a date's, join its right-to-left
 * run, and print before the name. Other text is returned as it is, so a Latin header stays
 * plain text that jsPDF's own fonts can write.
 */
export function isolated(text: string): string {
  return RIGHT_TO_LEFT.test(text) ? `\u2068${text}\u2069` : text;
}

/**
 * A header's or footer's text with its placeholders, such as `${date}`, filled in from `values`,
 * each value set apart from the text around it (`isolated`). A placeholder with no value, such
 * as `${pageCount}` in the browser's print, which only the browser knows, is left out.
 */
export function fillPlaceholders(
  template: string,
  values: Record<string, string>
): string {
  return template.replace(/\$\{(\w+)\}/g, (_, key: string) =>
    isolated(values[key] ?? '')
  );
}

/** A header or footer with each of its texts filled in from `values`. */
export function fillFields(
  fields: PageSetupFields,
  values: Record<string, string>
): PageSetupFields {
  return {
    left: fillPlaceholders(fields.left ?? '', values).trim(),
    center: fillPlaceholders(fields.center ?? '', values).trim(),
    right: fillPlaceholders(fields.right ?? '', values).trim(),
  };
}

/**
 * `${currentUrl}`'s value: the dagboard's address, its origin and path, which a reader of the
 * printed page can open. The report's own query, `?layout=report`, is left out. Letters
 * outside ASCII, such as a Cyrillic or CJK dagboard name's, are shown as written; a space and the
 * rest of ASCII stay percent-encoded, so that the address still works as a link.
 */
export function currentUrl(
  location: Pick<Location, 'origin' | 'pathname'> = window.location
): string {
  const path = location.pathname.replace(/(%[89a-f][0-9a-f])+/gi, (bytes) => {
    try {
      return decodeURIComponent(bytes);
    } catch {
      return bytes;
    }
  });
  return `${location.origin}${path}`;
}
