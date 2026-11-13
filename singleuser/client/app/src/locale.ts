// The app's language, formats and time zone: kept per device in localStorage, never in the
// workspace, so a shared or exported workspace doesn't set its reader's. The page's `lang` and
// `dir` follow the language. Reading a saved choice back loads with it, so a visitor who never
// chose one loads nothing for it. Each language with a catalog in the model's catalogs/ is offered,
// and its catalog loads, as a chunk of its own, only once it's chosen, with the paid side's catalog
// of it, where `#paid` gives its screens. Dev and test builds offer the pseudo-locale, en-XA, which shows
// the text that isn't translated yet, and log each message the chosen catalog lacks; a release has
// neither. A tab follows the choice another tab saves, so its next change doesn't put back what
// it had before.
import {
  addLanguage,
  type Catalog,
  chooseLocale,
  localeChoice,
  PSEUDO_LOCALE,
  reportMissing,
  subscribeLocale,
  textDirection,
} from '@microquant/model/core/i18n/locale';
import { PAID } from '#paid';
import { LOCALE_KEY } from './locale-key.ts';

export { LOCALE_KEY };

// The catalogs, by their file, each loaded on its own
const CATALOGS = import.meta.glob<Catalog>('../../../../common/client/model/src/core/i18n/catalogs/*.json', { import: 'default' });

// dayjs' locales, which the date pickers' calendars name their months and weekdays in, by
// language, each loaded with its language's catalog, so the first load has none
const DAYJS_LOCALES: Readonly<Record<string, () => Promise<unknown>>> = {
  de: () => import('dayjs/locale/de.js'),
  es: () => import('dayjs/locale/es.js'),
  fr: () => import('dayjs/locale/fr.js'),
  it: () => import('dayjs/locale/it.js'),
  pt: () => import('dayjs/locale/pt.js'),
};

/** The paid side's catalog of `language`, where `#paid` gives its screens and has one. */
function paidCatalog(language: string): (() => Promise<Catalog>) | undefined {
  const catalogs = PAID.ui?.catalogs;
  return catalogs !== undefined && Object.hasOwn(catalogs, language) ? catalogs[language] : undefined;
}

/**
 * Offers each language that has a catalog, by its file's name, such as `it` for it.json. The paid
 * side's catalog of the language loads with it, and adds its screens' messages.
 */
function addCatalogs(): void {
  for (const [path, load] of Object.entries(CATALOGS)) {
    const language = /([^/]+)\.json$/.exec(path)![1]!;
    addLanguage(language, async () => {
      const [catalog, paid] = await Promise.all([load(), paidCatalog(language)?.(), DAYJS_LOCALES[language]?.()]);
      return { catalog: paid === undefined ? catalog : { ...catalog, ...paid } };
    });
  }
}

/**
 * Starts the saved choice, and keeps each later one with the page's `lang` and `dir`. Returns
 * what the app waits for before it renders where a choice was saved: it and its catalog.
 */
export function startLocale(): Promise<void> | undefined {
  addCatalogs();
  if (import.meta.env.DEV || import.meta.env.MODE === 'test') {
    addLanguage(PSEUDO_LOCALE, () => import('@microquant/model/core/i18n/pseudo').then(({ pseudoLocalize }) => ({ pseudo: pseudoLocalize })));
    reportMissing((message) => console.warn(`No translation of "${message}"`));
  }
  subscribeLocale(() => {
    const choice = localeChoice();
    document.documentElement.lang = choice.language;
    document.documentElement.dir = textDirection(choice.language);
    const json = JSON.stringify(choice);
    try {
      // What another tab saved, and this one now follows, isn't saved again
      if (localStorage.getItem(LOCALE_KEY) !== json) localStorage.setItem(LOCALE_KEY, json);
    } catch {
      // Kept for this visit only, where the browser keeps nothing
    }
  });
  // Another tab's Settings → Language
  window.addEventListener('storage', (event) => {
    if (event.key === LOCALE_KEY && event.newValue !== null) void chooseSaved(event.newValue);
  });
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(LOCALE_KEY);
  } catch {
    // Nothing saved, where the browser keeps nothing
  }
  if (saved === null) return undefined;
  return chooseSaved(saved);
}

/** Makes the saved choice `saved` the current one, or English where it isn't one. */
function chooseSaved(saved: string): Promise<void> {
  return import('@microquant/model/core/i18n/choice').then(({ parseLocaleChoice }) => {
    let choice: unknown;
    try {
      choice = JSON.parse(saved);
    } catch {
      choice = null;
    }
    return chooseLocale(parseLocaleChoice(choice));
  });
}
