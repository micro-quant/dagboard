import { localeTimeZone, numberSeparators, t } from '@microquant/model/core/i18n/locale';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import type {
  NamedVariable,
  TableType,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { fileNameBase } from '@microquant/ui-kit/core/utils/file-name.ts';

/** The most items of a list that the footer names before it counts the rest. */
const LIST_ITEMS = 6;

// A date input's value is the day's start in UTC, so it's shown in UTC; a time is shown in the
// chosen time zone
function dateText(date: Date, withTime: boolean, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    ...(withTime ? { timeStyle: 'short', timeZone: localeTimeZone() } : { timeZone: 'UTC' }),
  }).format(date);
}

function scalarText(value: unknown, type: string, locale: string): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? ''
      : dateText(value, type === 'datetime', locale);
  }
  if (typeof value === 'object') {
    return '';
  }
  if (typeof value === 'boolean') {
    return value ? t('Yes') : t('No');
  }
  if (typeof value === 'number') {
    // As a number input shows it: JavaScript's digits, with the chosen formats' decimal separator
    const decimal = numberSeparators()?.decimal;
    return decimal === undefined ? String(value) : String(value).replace('.', decimal);
  }
  return String(value);
}

// Items are joined with commas, or with semicolons where the chosen formats write decimals with a
// comma, so a list of numbers such as 1,5; 2 reads as two
function listText(items: string[]): string {
  const separator = numberSeparators()?.decimal === ',' ? '; ' : ', ';
  const named = items.slice(0, LIST_ITEMS).join(separator);
  return items.length > LIST_ITEMS
    ? t('{named} and {more} more', { named, more: items.length - LIST_ITEMS })
    : named;
}

/** A variable's value as the footer writes it, with lists and tables cut to their first items. */
export function variableText(variable: NamedVariable, locale: string): string {
  const { value, type, container } = variable;
  if (value === null || value === undefined) {
    return '';
  }
  switch (container) {
    case 'scalar':
      return scalarText(value, type, locale);
    case 'array':
      return listText(
        (value as readonly unknown[]).map((item) =>
          scalarText(item, type, locale)
        )
      );
    case 'series':
    case 'dataframe': {
      const table = value as TableType;
      const column = table.find((col) => !col.isIndex) ?? table[0];
      return column === undefined
        ? ''
        : listText(
            (column.values as unknown[]).map((item) =>
              scalarText(item, column.type, locale)
            )
          );
    }
    // A multimap or a scalarmap: its pairs, each as its name and its value
    default:
      return listText(
        (value as [string, unknown][]).map(
          ([key, item]) => `${key}: ${scalarText(item, 'datetime', locale)}`
        )
      );
  }
}

/** An input widget's values, as the footer writes them: a date range's two dates with a dash between. */
export function inputText(variables: NamedVariable[], locale: string): string {
  return variables
    .map((variable) => variableText(variable, locale))
    .filter((text) => text !== '')
    .join(' – ');
}

/**
 * When the report's results are from: the time a run last gave a node its results, or else, for a
 * dagboard that has never computed, its snapshot.
 */
export function resultsText(
  resultsAt: number | null,
  snapshotShown: boolean,
  locale: string
): string {
  if (resultsAt !== null) {
    return t('Results of {date}', { date: dateText(new Date(resultsAt), true, locale) });
  }
  return snapshotShown
    ? t("The snapshot's results: the dagboard hasn't computed yet")
    : t('No results yet');
}

/** The footer's credit: the deployment's name from the appearance, or the edition's. */
export function madeWithText(name: string): string {
  return t('Made with {name}', { name });
}

/** The dagboard's title, as its PDF writes it: "Untitled Dagboard" until it's saved. */
export function dagboardTitle(dashboardId: string): string {
  return dashboardId === NEW_PAGE_ID ? t('Untitled Dagboard') : dashboardId;
}

/**
 * The name of a PDF of the dagboard titled `title`: the title with what a file name can't
 * hold made `_`, and without the dots and spaces that a file name can't start or end with.
 */
export function pdfFileName(title: string): string {
  return `${pdfName(title)}.pdf`;
}

/** The name of a PDF of the dagboard titled `title`, as pdfFileName gives it, without its `.pdf`. */
export function pdfName(title: string): string {
  return fileNameBase(title) || t('Untitled Dagboard');
}
