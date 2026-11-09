import moment from 'moment';

import { localeTimeZone } from '../../i18n/locale.ts';

// Local times: the times the app shows and takes in the chosen time zone, or the browser's
// where it's "Automatic". A time is still one instant, in UTC across the bridge; only how it's shown
// and read changes.

const zoneFormats = new Map<string, Intl.DateTimeFormat>();

/** The minutes `timeZone`, or the browser's time zone, is ahead of UTC at `date`. */
export function zoneOffset(date: Date, timeZone = localeTimeZone()): number {
  if (timeZone === undefined) return -date.getTimezoneOffset();
  let format = zoneFormats.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    zoneFormats.set(timeZone, format);
  }
  const part: Record<string, number> = {};
  for (const { type, value } of format.formatToParts(date)) part[type] = Number(value);
  const wall = Date.UTC(part.year!, part.month! - 1, part.day!, part.hour!, part.minute!, part.second!);
  return Math.round((wall - Math.floor(date.getTime() / 1000) * 1000) / 60_000);
}

// The offsets zoneTime found, by time zone and by quarter hour: a zone's offset changes only on a
// quarter hour, and a chart's times, thousands of them, share few
const QUARTER_HOUR = 15 * 60_000;
const zoneOffsets = new Map<string, Map<number, number>>();

function cachedOffset(time: number, timeZone: string): number {
  let offsets = zoneOffsets.get(timeZone);
  if (offsets === undefined || offsets.size > 100_000) zoneOffsets.set(timeZone, (offsets = new Map()));
  const quarter = Math.floor(time / QUARTER_HOUR);
  let offset = offsets.get(quarter);
  if (offset === undefined) offsets.set(quarter, (offset = zoneOffset(new Date(quarter * QUARTER_HOUR), timeZone)));
  return offset;
}

/**
 * `time`, in milliseconds, moved by the chosen time zone's offset, so that its fields in UTC are its
 * wall-clock time there, for a chart that draws times in UTC alone. Where the time zone is
 * "Automatic", `time` itself. fromZoneTime turns it back.
 */
export function zoneTime(time: number): number {
  const timeZone = localeTimeZone();
  return timeZone === undefined ? time : time + cachedOffset(time, timeZone) * 60_000;
}

/** The time, in milliseconds, that zoneTime moves to `wall`. */
export function fromZoneTime(wall: number): number {
  const timeZone = localeTimeZone();
  if (timeZone === undefined) return wall;
  const guess = wall - cachedOffset(wall, timeZone) * 60_000;
  return wall - cachedOffset(guess, timeZone) * 60_000;
}

/** `date` as a moment in the chosen time zone, or in `timeZone`, to format or compare by day. */
export function localMoment(date: Date, timeZone = localeTimeZone()): moment.Moment {
  return timeZone === undefined ? moment(date) : moment(date).utcOffset(zoneOffset(date, timeZone));
}

/**
 * `date`'s wall-clock time in the chosen time zone, or `timeZone`, as milliseconds whose UTC fields
 * are that time: such as 02:30 on Mar 29 in Tokyo as 2026-03-29T02:30Z. A UTC Date has no clock
 * change, so it holds a time the browser's clock skips, which a local Date can't.
 * fromWallTime turns it back.
 */
export function wallTime(date: Date, timeZone = localeTimeZone()): number {
  return date.getTime() + zoneOffset(date, timeZone) * 60_000;
}

const HALF_DAY = 12 * 60 * 60_000;

/**
 * The instant whose wall-clock time in the chosen time zone, or `timeZone`, is `wall`'s UTC fields.
 * A time that happens twice there, when the clock goes back, is the first; a time the clock skips,
 * when it goes forward, is read with the offset before the change, so 02:30 is 03:30 after a jump
 * from 02:00 to 03:00, as JavaScript reads a skipped local time.
 */
export function fromWallTime(wall: number, timeZone = localeTimeZone()): Date {
  // The offsets half a day either side: a time zone changes its offset at most once in a day
  const before = wall - zoneOffset(new Date(wall - HALF_DAY), timeZone) * 60_000;
  const after = wall - zoneOffset(new Date(wall + HALF_DAY), timeZone) * 60_000;
  const holds = (time: number) => wallTime(new Date(time), timeZone) === wall;
  if (holds(before) && holds(after)) return new Date(Math.min(before, after));
  if (holds(after)) return new Date(after);
  return new Date(before);
}

/**
 * A Date whose own local fields are `date`'s wall-clock time in the chosen time zone, for pickers
 * and libraries that work in the browser's time; fromWallClock turns it back. `timeZone` instead of
 * the chosen one, for a picker that shows another. A time the browser's clock skips can't be
 * a local Date, so it moves an hour on: work with wallTime where that matters.
 */
export function wallClock(date: Date, timeZone = localeTimeZone()): Date {
  if (timeZone === undefined) return new Date(date.getTime());
  const wall = new Date(wallTime(date, timeZone));
  return new Date(
    wall.getUTCFullYear(),
    wall.getUTCMonth(),
    wall.getUTCDate(),
    wall.getUTCHours(),
    wall.getUTCMinutes(),
    wall.getUTCSeconds(),
    wall.getUTCMilliseconds()
  );
}

/** The instant whose wall-clock time in the chosen time zone, or `timeZone`, is `local`'s own local fields. */
export function fromWallClock(local: Date, timeZone = localeTimeZone()): Date {
  if (timeZone === undefined) return new Date(local.getTime());
  const wall = Date.UTC(
    local.getFullYear(),
    local.getMonth(),
    local.getDate(),
    local.getHours(),
    local.getMinutes(),
    local.getSeconds(),
    local.getMilliseconds()
  );
  return fromWallTime(wall, timeZone);
}
