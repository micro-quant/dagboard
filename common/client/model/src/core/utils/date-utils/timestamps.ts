// The timestamps the wire carries, as protojson writes them, to and from milliseconds since the
// epoch.

import moment from 'moment';

// const TIMESTAMP_FORMAT = 'YYYY-MM-DD[T]HH:mm:ss.SSSSSSSSSZ';
export const DT_ISO_8601_PARTIAL = 'YYYY-MM-DD[T]HH:mm:ss';

function formatIsoWithTrimmedMillis(dt: moment.Moment): string {
  const base = dt.format(DT_ISO_8601_PARTIAL);
  const millis = dt.milliseconds();

  if (millis === 0) return `${base}Z`;

  // Convert milliseconds to trimmed decimal (e.g., 120 → ".12", 100 → ".1")
  const msStr = (millis / 1000).toFixed(3).slice(1).replace(/0+$/, '');
  return `${base}${msStr}Z`;
}

export function numberToTimestamp(numMs: number): string {
  const dt = moment.utc(numMs);
  return formatIsoWithTrimmedMillis(dt);
}

const daysInMonth = (year: number, month: number) =>
  month === 2 ? (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28) : month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;

// The number in text's digits from `from` up to `to`, or -1 where one isn't a digit
function digitsAt(text: string, from: number, to: number): number {
  let value = 0;
  for (let i = from; i < to; i++) {
    const digit = text.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) {
      return -1;
    }
    value = value * 10 + digit;
  }
  return value;
}

/**
 * RFC 3339 as protojson writes a Timestamp, `2020-01-02T03:04:05Z`, with up to nine digits of a
 * second, or at an offset such as `+05:30`, as milliseconds since the epoch; NaN for anything else.
 * The digits past the milliseconds are dropped, as moment drops them.
 */
function rfc3339Millis(text: string): number {
  const n = text.length;
  if (
    n < 20 ||
    text.charCodeAt(4) !== 45 || // -
    text.charCodeAt(7) !== 45 ||
    text.charCodeAt(10) !== 84 || // T
    text.charCodeAt(13) !== 58 || // :
    text.charCodeAt(16) !== 58
  ) {
    return NaN;
  }
  const year = digitsAt(text, 0, 4);
  const month = digitsAt(text, 5, 7);
  const day = digitsAt(text, 8, 10);
  const hour = digitsAt(text, 11, 13);
  const minute = digitsAt(text, 14, 16);
  const second = digitsAt(text, 17, 19);
  let at = 19;
  let millis = 0;
  if (text.charCodeAt(at) === 46) {
    // .
    const fraction = ++at;
    while (at < n && at - fraction < 10 && text.charCodeAt(at) >= 48 && text.charCodeAt(at) <= 57) {
      at++;
    }
    const digits = at - fraction;
    if (digits === 0 || digits > 9) {
      return NaN;
    }
    millis = digitsAt(text, fraction, fraction + Math.min(digits, 3)) * (digits >= 3 ? 1 : digits === 2 ? 10 : 100);
  }
  let offset = 0;
  if (at === n - 1 && text.charCodeAt(at) === 90) {
    // Z
  } else if (at === n - 6 && (text.charCodeAt(at) === 43 || text.charCodeAt(at) === 45) && text.charCodeAt(at + 3) === 58) {
    // +hh:mm or -hh:mm
    const offsetHours = digitsAt(text, at + 1, at + 3);
    const offsetMinutes = digitsAt(text, at + 4, at + 6);
    if (offsetHours < 0 || offsetHours > 23 || offsetMinutes < 0 || offsetMinutes > 59) {
      return NaN;
    }
    offset = (text.charCodeAt(at) === 45 ? -1 : 1) * (offsetHours * 60 + offsetMinutes) * 60_000;
  } else {
    return NaN;
  }
  // Date.UTC takes years below 100 as 19xx, and moment has its own view of what's out of range
  if (
    year < 100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return NaN;
  }
  return Date.UTC(year, month - 1, day, hour, minute, second, millis) - offset;
}

/**
 * A wire timestamp's milliseconds since the epoch, as moment.utc reads it. A table's times are a
 * million of them, which moment's parser took 8 s for on the page's main thread, so
 * protojson's form is read by hand, and anything else by moment, which reads a time without an
 * offset in UTC.
 */
export function timestampToNumber(timestamp: string): number {
  const millis = rfc3339Millis(timestamp);
  return Number.isNaN(millis) ? moment.utc(timestamp).valueOf() : millis;
}
