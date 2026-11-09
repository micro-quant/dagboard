// The days the date inputs carry, each as its start in UTC, and the days and ranges they offer.

import moment from 'moment';

import { localeTimeZone } from '../../i18n/locale.ts';
import { firstDayOfWeek } from '../../i18n/week.ts';
import { fromWallTime, wallTime } from './zones.ts';

/**
 * The ranges the Date Range's buttons pick, in the chosen time zone. Weeks start on `firstDay`, 0
 * for Sunday to 6 for Saturday: the chosen formats' first day, as the calendar's weeks do.
 */
export function getCommonDateRanges(firstDay: number = firstDayOfWeek()) {
  // Today's wall clock in the chosen time zone, in a UTC moment's fields: a UTC moment has no
  // clock change, so a day the browser skips an hour on is still whole
  const now = () => moment.utc(wallTime(new Date()));
  const range = (from: moment.Moment, to: moment.Moment) => ({
    fromDate: fromWallTime(from.valueOf()),
    toDate: fromWallTime(to.valueOf()),
  });
  // moment's startOf('week') takes its locale's first day, which is Sunday in the only one loaded
  const startOfWeek = (at: moment.Moment) =>
    at.clone().startOf('day').subtract((at.day() - firstDay + 7) % 7, 'days');
  const endOfWeek = (at: moment.Moment) => startOfWeek(at).add(6, 'days').endOf('day');
  const lastWeek = now().subtract(1, 'weeks');
  return {
    lastWeek: range(startOfWeek(lastWeek), endOfWeek(lastWeek)),
    lastMonth: range(now().subtract(1, 'months').startOf('month'), now().subtract(1, 'months').endOf('month')),
    WTD: range(startOfWeek(now()), now()),
    MTD: range(now().startOf('month'), now()),
    YTD: range(now().startOf('year'), now()),
  };
}

/**
 * The days the date inputs offer, from the start of today: in UTC, or `inLocal` in the chosen time
 * zone, or in `timeZone`.
 */
export function getCommonDates(inLocal?: boolean, timeZone = localeTimeZone()) {
  const startOfDay = moment.utc(inLocal ? wallTime(new Date(), timeZone) : undefined).startOf('day');
  const day = (at: moment.Moment) => (inLocal ? fromWallTime(at.valueOf(), timeZone) : at.toDate());
  const today = day(startOfDay);
  const daysAgo1 = day(startOfDay.clone().subtract(1, 'days'));
  const weeksAgo1 = day(startOfDay.clone().subtract(1, 'weeks'));
  const weeksAgo2 = day(startOfDay.clone().subtract(2, 'weeks'));
  const monthsAgo1 = day(startOfDay.clone().subtract(1, 'months'));
  const monthsAgo12 = day(startOfDay.clone().subtract(12, 'months'));

  return {
    today,
    daysAgo1,
    weeksAgo1,
    weeksAgo2,
    monthsAgo1,
    monthsAgo12,
  };
}

/** The day `date` falls on in the chosen time zone, as a date input carries a day: its start in UTC. */
export function utcDay(date: Date): Date {
  return moment.utc(wallTime(date)).startOf('day').toDate();
}

/**
 * The start, in the chosen time zone, of the day a date input carries as its start in UTC. Where
 * the clock skips midnight that day, the day starts at the time it jumps to.
 */
export function localDay(date: Date): Date {
  return fromWallTime(moment.utc(date).startOf('day').valueOf());
}

/** The day a day picker gives or shows, YYYY-MM-DD, as a date input carries it: its start in UTC. */
export function pickerDayToUtc(day: string): Date {
  return moment.utc(day, 'YYYY-MM-DD').toDate();
}

/** The day a date input carries as its start in UTC, as a day picker takes it: YYYY-MM-DD. */
export function utcToPickerDay(date: Date): string {
  return moment.utc(date).format('YYYY-MM-DD');
}
