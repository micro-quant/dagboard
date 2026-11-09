// The model's dates and times: times as text, in UTC or the chosen time zone, and read back from
// text. The wire's timestamps, the names of months and weekdays, the time zones' wall-clock times
// and the date inputs' days are in date-utils/, and are exported from here too.

import moment from 'moment';

import { dateTimeFormat, keepsEnglishFormats, localeTimeZone } from '../i18n/locale.ts';
import { namesLocale } from './date-utils/names.ts';
import { fromWallTime, localMoment } from './date-utils/zones.ts';

export { DT_ISO_8601_PARTIAL, numberToTimestamp, timestampToNumber } from './date-utils/timestamps.ts';
export { namesLocale } from './date-utils/names.ts';
export {
  zoneOffset,
  zoneTime,
  fromZoneTime,
  localMoment,
  wallTime,
  fromWallTime,
  wallClock,
  fromWallClock,
} from './date-utils/zones.ts';
export {
  getCommonDateRanges,
  getCommonDates,
  utcDay,
  localDay,
  pickerDayToUtc,
  utcToPickerDay,
} from './date-utils/days.ts';

/**
 * `date` as text in UTC. `inLanguage`: its names of months and weekdays in the chosen language,
 * for text that's only shown, rather than read back.
 */
export function dateToUtcText(
  date: Date | null | undefined,
  format: string,
  inLanguage = false
): string {
  if (date == null || date == undefined) {
    return '';
  }
  const utc = moment(date).utc();
  return (inLanguage ? utc.locale(namesLocale()) : utc).format(format);
}

/**
 * `date` as text in the chosen time zone, or in `timeZone`. `inLanguage`: its names of months and
 * weekdays in the chosen language, for text that's only shown, rather than read back.
 */
export function dateToLocalText(
  date: Date | null | undefined,
  format: string,
  timeZone = localeTimeZone(),
  inLanguage = false
): string {
  if (date == null || date == undefined) {
    return '';
  }
  const local = localMoment(date, timeZone);
  return (inLanguage ? local.locale(namesLocale()) : local).format(format);
}

/** The moment format of a table's time that has no format of its own, in English's formats. */
export const CELL_TIME_FORMAT = 'MMM DD YYYY, HH:mm:ss';

/**
 * A table's time as text: a datetime in the chosen time zone, or in UTC where the time zone
 * is "Automatic", as tables showed them before there was a choice; a date, which is a day, in UTC.
 * Without a `format`, it's `english` in English's formats, and otherwise the chosen formats'
 * digits, such as 05.10.2026, with the time of a datetime. A format's names of months and weekdays
 * are in the chosen language.
 */
export function cellTimeText(
  date: Date | null | undefined,
  format: string | undefined,
  type: string,
  english = CELL_TIME_FORMAT
): string {
  const local = type == 'datetime' && localeTimeZone() !== undefined;
  if (!format && !keepsEnglishFormats() && date != null && moment(date).isValid()) {
    return dateTimeFormat({
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      ...(type == 'datetime' && { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      timeZone: local ? localeTimeZone() : 'UTC',
    }).format(moment(date).toDate());
  }
  return local
    ? dateToLocalText(date, format || english, undefined, true)
    : dateToUtcText(date, format || english, true);
}

/** `text`, a time in `format` such as 'MM/DD/YYYY HH:mm', read in the chosen time zone, or `timeZone`. */
export function parseLocalText(text: string, format: string, timeZone = localeTimeZone()): Date {
  // Read in UTC, which has no clock change, so a time the browser's clock skips is still read
  const wall = moment.utc(text, format);
  return wall.isValid() ? fromWallTime(wall.valueOf(), timeZone) : wall.toDate();
}
