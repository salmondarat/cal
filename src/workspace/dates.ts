// Central date/time helpers for the workspace. Every module (planner, calendar,
// tasks, booking) goes through this file so there is exactly one interpretation
// of a calendar day.
//
// Two kinds of value:
//   - LocalDateKey `YYYY-MM-DD` — a wall-clock day in the user's timezone.
//   - Instant — an ISO 8601 UTC string, built from a date key + time when the
//     user means a real moment.
//
// Day arithmetic never goes through a local Date: keys are converted to UTC
// midnight, shifted there, and formatted back. UTC has no DST, so adding a day
// always lands on the next calendar day — on spring-forward, fall-back, and
// month-end alike. Local Date objects are only created when a real instant is
// needed (combineLocalDateTime).

import type { IsoDateTime, LocalDateKey, LocalTimeKey } from '../types/workspace.ts';

const DAY_MS = 86_400_000;
const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_KEY_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Throws a RangeError with a stable message for invalid date keys. */
function invalidDateKey(value: unknown): never {
  throw new RangeError(`Invalid local date key: ${String(value)}`);
}

function invalidTimeKey(value: unknown): never {
  throw new RangeError(`Invalid local time key: ${String(value)}`);
}

/** `YYYY-MM-DD` from explicit parts; month is 1-12. */
export function formatDateKey(year: number, month: number, day: number): LocalDateKey {
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${String(year).padStart(4, '0')}-${mm}-${dd}`;
}

/** Local calendar day of a Date (no UTC shift near midnight). */
export function toDateKey(date: Date = new Date()): LocalDateKey {
  return formatDateKey(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/** Local wall-clock time of a Date. */
export function toTimeKey(date: Date = new Date()): LocalTimeKey {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function isDateKey(value: unknown): value is LocalDateKey {
  const match = typeof value === 'string' ? DATE_KEY_PATTERN.exec(value) : null;
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return month >= 1 && month <= 12 && day >= 1 && day <= monthLength(year, month);
}

export function isTimeKey(value: unknown): value is LocalTimeKey {
  return typeof value === 'string' && TIME_KEY_PATTERN.test(value);
}

export interface DateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

/** Parses a validated date key; throws RangeError when malformed or impossible. */
export function parseDateKey(key: LocalDateKey): DateParts {
  const match = typeof key === 'string' ? DATE_KEY_PATTERN.exec(key) : null;
  if (!match) return invalidDateKey(key);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > monthLength(year, month)) {
    return invalidDateKey(key);
  }
  return { year, month, day };
}

export interface TimeParts {
  hours: number; // 0-23
  minutes: number; // 0-59
}

/** Parses `HH:mm`; throws RangeError when malformed. */
export function parseTimeKey(key: LocalTimeKey): TimeParts {
  const match = typeof key === 'string' ? TIME_KEY_PATTERN.exec(key) : null;
  if (!match) return invalidTimeKey(key);
  return { hours: Number(match[1]), minutes: Number(match[2]) };
}

/** Number of days in a month (month is 1-12). */
export function monthLength(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** UTC midnight of a date key. Stable arithmetic base — never a local Date. */
function utcMs(key: LocalDateKey): number {
  const { year, month, day } = parseDateKey(key);
  return Date.UTC(year, month - 1, day);
}

function keyFromUtcMs(ms: number): LocalDateKey {
  const date = new Date(ms);
  return formatDateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

/** Adds whole days. DST-safe: the wall-clock key advances by exactly N days. */
export function addDays(key: LocalDateKey, days: number): LocalDateKey {
  if (!Number.isInteger(days)) throw new RangeError(`Days must be an integer: ${days}`);
  return keyFromUtcMs(utcMs(key) + days * DAY_MS);
}

/** Adds whole months, clamping to the target month's length (Jan 31 → Feb 28). */
export function addMonths(key: LocalDateKey, months: number): LocalDateKey {
  if (!Number.isInteger(months)) throw new RangeError(`Months must be an integer: ${months}`);
  const { year, month, day } = parseDateKey(key);
  const zeroBased = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(zeroBased / 12);
  const targetMonth = (zeroBased % 12) + 1;
  const targetDay = Math.min(day, monthLength(targetYear, targetMonth));
  return formatDateKey(targetYear, targetMonth, targetDay);
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from: LocalDateKey, to: LocalDateKey): number {
  return Math.round((utcMs(to) - utcMs(from)) / DAY_MS);
}

/** Lexicographic order works because keys are zero-padded ISO dates. */
export function compareDateKeys(a: LocalDateKey, b: LocalDateKey): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function minDateKey(a: LocalDateKey, b: LocalDateKey): LocalDateKey {
  return compareDateKeys(a, b) <= 0 ? a : b;
}

export function maxDateKey(a: LocalDateKey, b: LocalDateKey): LocalDateKey {
  return compareDateKeys(a, b) >= 0 ? a : b;
}

/** Local day index, 0 = Sunday … 6 = Saturday. */
export function weekdayIndex(key: LocalDateKey): number {
  return new Date(utcMs(key)).getUTCDay();
}

/** First day of the week containing `key`. Default weeks start on Monday. */
export function startOfWeek(key: LocalDateKey, weekStartsOn: 0 | 1 = 1): LocalDateKey {
  const offset = (weekdayIndex(key) - weekStartsOn + 7) % 7;
  return addDays(key, -offset);
}

export function endOfWeek(key: LocalDateKey, weekStartsOn: 0 | 1 = 1): LocalDateKey {
  return addDays(startOfWeek(key, weekStartsOn), 6);
}

export function startOfMonth(key: LocalDateKey): LocalDateKey {
  const { year, month } = parseDateKey(key);
  return formatDateKey(year, month, 1);
}

export function endOfMonth(key: LocalDateKey): LocalDateKey {
  const { year, month } = parseDateKey(key);
  return formatDateKey(year, month, monthLength(year, month));
}

/** Every date key from `from` to `to`, inclusive. */
export function dateKeyRange(from: LocalDateKey, to: LocalDateKey): LocalDateKey[] {
  const span = daysBetween(from, to);
  if (span < 0) return [];
  const keys: LocalDateKey[] = [];
  for (let offset = 0; offset <= span; offset += 1) keys.push(addDays(from, offset));
  return keys;
}

/** Local midnight of a date key. Use only when a real Date is required. */
export function dateKeyToLocalDate(key: LocalDateKey): Date {
  const { year, month, day } = parseDateKey(key);
  return new Date(year, month - 1, day);
}

/** Local Date for a date key + wall-clock time; correct across DST transitions. */
export function combineLocalDateTime(key: LocalDateKey, time: LocalTimeKey): Date {
  const { year, month, day } = parseDateKey(key);
  const { hours, minutes } = parseTimeKey(time);
  return new Date(year, month - 1, day, hours, minutes, 0, 0);
}

/** Instant (ISO UTC) for a local date key + wall-clock time. */
export function localDateTimeToIso(key: LocalDateKey, time: LocalTimeKey): IsoDateTime {
  return combineLocalDateTime(key, time).toISOString();
}

/** Local date key of an instant. */
export function isoToDateKey(iso: IsoDateTime): LocalDateKey {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new RangeError(`Invalid ISO instant: ${iso}`);
  return toDateKey(date);
}

/** Local time key of an instant. */
export function isoToTimeKey(iso: IsoDateTime): LocalTimeKey {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new RangeError(`Invalid ISO instant: ${iso}`);
  return toTimeKey(date);
}

export function minutesOfDay(time: LocalTimeKey): number {
  const { hours, minutes } = parseTimeKey(time);
  return hours * 60 + minutes;
}

/** `HH:mm` from minutes since midnight; throws outside 0-1439. */
export function timeKeyFromMinutes(minutes: number): LocalTimeKey {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes >= 1440) {
    throw new RangeError(`Minutes out of range: ${minutes}`);
  }
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Duration between two wall-clock times on one day; end must be later. */
export function minutesBetweenTimes(start: LocalTimeKey, end: LocalTimeKey): number {
  return minutesOfDay(end) - minutesOfDay(start);
}

export function addMinutesToTime(time: LocalTimeKey, minutes: number): { dateOffset: number; time: LocalTimeKey } {
  const total = minutesOfDay(time) + minutes;
  const dateOffset = Math.floor(total / 1440);
  return { dateOffset, time: timeKeyFromMinutes(((total % 1440) + 1440) % 1440) };
}

/**
 * A date with no time is an all-day value; a time without a date is invalid.
 * Returns the validation error, or null when the pair is well-formed.
 */
export function validateDueDateTime(
  dueDate: LocalDateKey | null,
  dueTime: LocalTimeKey | null,
): string | null {
  if (dueDate !== null && !isDateKey(dueDate)) return 'Due date is not a valid local date.';
  if (dueTime !== null && !isTimeKey(dueTime)) return 'Due time is not a valid local time.';
  if (dueTime !== null && dueDate === null) return 'A due time needs a due date.';
  return null;
}

/** All-day means a date without a time. */
export function isAllDay(dueDate: LocalDateKey | null, dueTime: LocalTimeKey | null): boolean {
  return dueDate !== null && dueTime === null;
}

/** Timed means both a date and a time. */
export function isTimed(dueDate: LocalDateKey | null, dueTime: LocalTimeKey | null): boolean {
  return dueDate !== null && dueTime !== null;
}
