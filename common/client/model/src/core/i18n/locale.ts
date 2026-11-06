// The app's language, formats and time zone, and `t`, which translates its text. English is
// the source: the English text stays in the code as the message, and it is the key of the other
// languages' catalogs, which load only when one is chosen, so English adds no catalog to the first
// load. A message a catalog doesn't have falls back to English. The choice is the user's, per
// device: the edition keeps it, and calls chooseLocale with it before it renders.
import { formatMessage, literalMessage, type MessageValues } from './message.ts';

/** What the user chose in Settings → Language. */
export interface LocaleChoice {
  /** The app's language, such as `en` or `it`. */
  readonly language: string;
  /** The locale numbers, dates and currency are in, such as `en-GB`, or null for the language's. */
  readonly formats: string | null;
  /** An IANA time zone, such as `Europe/Rome`, or null for the browser's. */
  readonly timeZone: string | null;
}

/** A catalog: the English messages and their translations. */
export type Catalog = Readonly<Record<string, string>>;

/** A language's text: its catalog, or for the pseudo-locale, a change to the English text. */
interface Translation {
  readonly catalog?: Catalog;
  readonly pseudo?: (text: string) => string;
}

/** English, with the formats and time zone of the browser. */
export const ENGLISH: LocaleChoice = { language: 'en', formats: null, timeZone: null };

/** The pseudo-locale of dev and test builds: accented, longer and in brackets. */
export const PSEUDO_LOCALE = 'en-XA';

// The languages besides English, with their catalogs' loaders
const languages = new Map<string, () => Promise<Translation>>();
// The choice, its text, and its formats once one is needed
let current: {
  choice: LocaleChoice;
  translation: Translation;
  numbers?: Intl.NumberFormat;
  dates?: Intl.DateTimeFormat;
  formats?: string;
  separators?: NumberSeparators | null;
} = {
  choice: ENGLISH,
  translation: {},
};
let chosen = 0;
const listeners = new Set<() => void>();
let missing: ((message: string) => void) | undefined;

/** Adds a language and its loader: the pseudo-locale, which dev and test builds add. */
export function addLanguage(language: string, load: () => Promise<Translation>): void {
  languages.set(language, load);
}

/** The languages the app offers: English first, then those with a catalog. */
export function appLanguages(): string[] {
  return ['en', ...languages.keys()];
}

/** Calls `report` with each message the chosen language's catalog doesn't have, as dev builds do. */
export function reportMissing(report: ((message: string) => void) | undefined): void {
  missing = report;
}

/** The current choice. */
export function localeChoice(): LocaleChoice {
  return current.choice;
}

/** Calls `listener` after each change of the choice, until the returned function is called. */
export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * Loads the language's catalog, then makes `choice` the current one. A language the app doesn't
 * offer is English. Of two calls, the later one wins.
 */
export async function chooseLocale(choice: LocaleChoice): Promise<void> {
  const call = ++chosen;
  const load = languages.get(choice.language);
  const translation = load === undefined ? {} : await load();
  if (call !== chosen) return;
  current = { choice: load === undefined ? { ...choice, language: 'en' } : choice, translation };
  listeners.forEach((listener) => listener());
}

/** `message`, in the chosen language, with `values` in its placeholders. */
export function t(message: string, values: MessageValues = {}): string {
  const { catalog, pseudo } = current.translation;
  const translated = catalog?.[message];
  if (catalog !== undefined && translated === undefined) missing?.(message);
  const text = formatMessage(translated ?? message, values, current.choice.language, numberFormat(), dateTimeFormat(), pseudo);
  return pseudo === undefined ? text : `[${text}${'~'.repeat(Math.ceil(text.length * 0.35))}]`;
}

/**
 * `text`, which is data rather than a message, such as a built-in widget's setting's name, in the
 * chosen language: its catalogs' key is literalMessage's, which check:i18n collects.
 */
export function tText(text: string): string {
  return t(literalMessage(text));
}

/**
 * A `t` in `language`, once its catalog has loaded, without choosing it: such as for an offer of the
 * language, in it. A language the app doesn't offer is English.
 */
export async function translatorIn(language: string): Promise<typeof t> {
  const load = languages.get(language);
  const { catalog, pseudo } = load === undefined ? {} : await load();
  const numbers = new Intl.NumberFormat(language);
  const dates = new Intl.DateTimeFormat(language);
  return (message, values = {}) => formatMessage(catalog?.[message] ?? message, values, language, numbers, dates, pseudo);
}

/** The browser's locale, or where it isn't a valid tag, as `en-US@posix` is, the runtime's. */
function browserLocale(): string {
  try {
    const tag = (globalThis as { navigator?: { language?: string } }).navigator?.language;
    return Intl.getCanonicalLocales(tag)[0] ?? 'en-US';
  } catch {
    return new Intl.DateTimeFormat().resolvedOptions().locale;
  }
}

/**
 * `tag` in the Gregorian calendar and with Latin digits, as the date pickers, the charts' axes and
 * the number inputs read and write them: `th-TH`, whose calendar is the Buddhist one, is
 * `th-TH-u-ca-gregory`, and `fa-IR` `fa-IR-u-ca-gregory-nu-latn`. Other tags stay as they are.
 */
function gregorianLatin(tag: string): string {
  try {
    const { calendar, numberingSystem } = new Intl.DateTimeFormat(tag).resolvedOptions();
    if (calendar === 'gregory' && numberingSystem === 'latn') return tag;
    return new Intl.Locale(tag, {
      ...(calendar !== 'gregory' && { calendar: 'gregory' }),
      ...(numberingSystem !== 'latn' && { numberingSystem: 'latn' }),
    }).toString();
  } catch {
    return tag;
  }
}

/**
 * The locale numbers, dates and currency are in. "Same as language" is the browser's locale in
 * English, the language the app starts in, and in a language the browser has too, in the
 * Gregorian calendar and with Latin digits; in another language, it is that language in the
 * browser's region, such as `it-DE`.
 */
export function formatLocale(choice?: LocaleChoice): string {
  if (choice !== undefined) return choiceFormats(choice);
  // The current choice's, worked out once: the charts ask for it for each number they write
  return (current.formats ??= choiceFormats(current.choice));
}

/** The formats of `choice`, which formatLocale describes. */
function choiceFormats(choice: LocaleChoice): string {
  if (choice.formats !== null) return choice.formats;
  return languageFormats(choice);
}

/** The formats of "Same as language", which formatLocale describes. */
function languageFormats(choice: LocaleChoice): string {
  const browser = gregorianLatin(browserLocale());
  const language = choice.language === PSEUDO_LOCALE ? 'en' : choice.language;
  try {
    const { language: browsers, region } = new Intl.Locale(browser);
    if (language === 'en' || language === browsers) return browser;
    return new Intl.Locale(language, region === undefined ? {} : { region }).baseName;
  } catch {
    return language === 'en' ? browser : language;
  }
}

/** The chosen time zone, or undefined for the browser's. */
export function localeTimeZone(): string | undefined {
  return current.choice.timeZone ?? undefined;
}

/** A number format in the chosen locale. */
export function numberFormat(options?: Intl.NumberFormatOptions): Intl.NumberFormat {
  if (options !== undefined) return new Intl.NumberFormat(formatLocale(), options);
  return (current.numbers ??= new Intl.NumberFormat(formatLocale()));
}

/** A date and time format in the chosen locale and time zone, unless `options` names another. */
export function dateTimeFormat(options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  if (options !== undefined) return new Intl.DateTimeFormat(formatLocale(), { timeZone: localeTimeZone(), ...options });
  return (current.dates ??= new Intl.DateTimeFormat(formatLocale(), { dateStyle: 'medium', timeZone: localeTimeZone() }));
}

/**
 * `date` as toLocaleDateString gives it, or `withTime` toLocaleString, in the chosen locale and time
 * zone: 28/10/2026, or 28/10/2026, 14:05:00.
 */
export function formatDate(date: Date | number, withTime = false): string {
  return dateTimeFormat({
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    ...(withTime && { hour: 'numeric', minute: 'numeric', second: 'numeric' }),
  }).format(date);
}

/** `items` as a sentence lists them, in the chosen language: "A, B and C", or with `disjunction`, "A, B or C". */
export function formatList(items: readonly string[], type: 'conjunction' | 'disjunction' = 'conjunction'): string {
  const language = current.choice.language === PSEUDO_LOCALE ? 'en' : current.choice.language;
  return new Intl.ListFormat(language, { type }).format(items);
}

/** A number format's separators: 1,234.5 has the group `,` and the decimal `.`. */
interface NumberSeparators {
  readonly group: string;
  readonly decimal: string;
}

// Whether the user kept English's formats: English, or the pseudo-locale, with "Same as language"
const englishFormats = () => current.choice.formats === null && (current.choice.language === 'en' || current.choice.language === PSEUDO_LOCALE);

/** Whether numbers and dates keep English's formats: no formats picked, in English or the pseudo-locale. */
export function keepsEnglishFormats(): boolean {
  return englishFormats();
}

/**
 * The chosen formats' locale, or `english` until a user picks formats or another language, for text
 * whose formats were fixed before there was a choice, such as a billing day's en-GB 22 November 2026.
 */
export function formatsOr(english: string): string {
  return englishFormats() ? english : formatLocale();
}

/**
 * The chosen formats' separators, for numbers in a format written in English's, such as a table
 * column's `0,0.00`; or undefined until a user picks formats or another language, so those keep
 * English's, as they always have.
 */
export function numberSeparators(): NumberSeparators | undefined {
  if (current.separators === undefined) {
    if (englishFormats()) {
      current.separators = null;
    } else {
      const parts = numberFormat().formatToParts(12345.6);
      const part = (type: string, english: string) => parts.find((it) => it.type === type)?.value ?? english;
      current.separators = { group: part('group', ','), decimal: part('decimal', '.') };
    }
  }
  return current.separators ?? undefined;
}

/** The direction of `language`'s text. */
export function textDirection(language: string): 'ltr' | 'rtl' {
  return /^(ar|ckb|dv|fa|he|ps|sd|ug|ur|yi)(-|$)/.test(language) ? 'rtl' : 'ltr';
}

/** `language`'s name in itself, such as "Deutsch" for `de`. */
export function languageName(language: string): string {
  const name = new Intl.DisplayNames([language], { type: 'language' }).of(language) ?? language;
  return name.charAt(0).toLocaleUpperCase(language) + name.slice(1);
}
