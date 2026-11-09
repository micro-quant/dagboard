// The names of months and weekdays in the chosen language, as moment locales.

import moment from 'moment';

import { localeChoice } from '../../i18n/locale.ts';

// The moment locales of the languages whose names of months and weekdays have been defined
const namedLanguages = new Map<string, string>();

/**
 * The moment locale that names months and weekdays in the chosen language, such as `Oktober` and
 * `Montag` for a format's `MMMM` and `dddd` in German, as the charts' axes and the date pickers
 * name them; English's for English. moment has names only for the locales it loads, so the names
 * are Intl's, in the Gregorian calendar, defined once for each language, and moment's own locale,
 * which parses and writes the dates the bricks read, stays English.
 */
export function namesLocale(): string {
  const { language } = localeChoice();
  if (language == 'en' || language.startsWith('en-')) return 'en';
  let name = namedLanguages.get(language);
  if (name === undefined) {
    name = `names-${language.toLowerCase()}`;
    const tag = `${language}-u-ca-gregory`;
    const names = (options: Intl.DateTimeFormatOptions, dates: number[]) =>
      dates.map(
        (date) =>
          new Intl.DateTimeFormat(tag, { ...options, timeZone: 'UTC' })
            .formatToParts(date)
            .find((part) => part.type == Object.keys(options).find((key) => key != 'day'))!.value
      );
    const months = Array.from({ length: 12 }, (_, month) => Date.UTC(2026, month, 5));
    // 4 Jan 2026 is a Sunday, moment's first weekday
    const days = Array.from({ length: 7 }, (_, day) => Date.UTC(2026, 0, 4 + day));
    const own = moment.locale();
    moment.defineLocale(name, {
      parentLocale: 'en',
      // As a day names it, which some languages inflect: "5 октября"
      months: names({ day: 'numeric', month: 'long' }, months),
      monthsShort: names({ day: 'numeric', month: 'short' }, months),
      weekdays: names({ weekday: 'long' }, days),
      weekdaysShort: names({ weekday: 'short' }, days),
      weekdaysMin: names({ weekday: 'narrow' }, days),
    });
    // defineLocale makes the new locale moment's own as well
    moment.locale(own);
    namedLanguages.set(language, name);
  }
  return name;
}
