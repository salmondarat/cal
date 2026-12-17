// Recurrence for tasks: daily, weekly (same weekday or selected weekdays), and
// monthly. Pure date-key math — no RRULE library, no local Date arithmetic, so
// DST never shifts an occurrence.
//
// Duplicate completion is handled by an occurrence key (`<taskId>@<dueDate>`).
// Completing one occurrence twice recomputes the same next date and the caller
// can see that the next occurrence is already present.

import type { LocalDateKey, RecurrenceRule } from '../types/workspace.ts';
import {
  addDays,
  formatDateKey,
  monthLength,
  parseDateKey,
  weekdayIndex,
} from './dates.ts';

function normalizeInterval(interval: number | undefined): number {
  if (interval === undefined) return 1;
  if (!Number.isInteger(interval) || interval < 1) {
    throw new RangeError(`Recurrence interval must be a positive integer: ${interval}`);
  }
  return interval;
}

function normalizeWeekdays(weekdays: number[] | undefined): number[] {
  if (!weekdays || weekdays.length === 0) return [];
  const unique = [...new Set(weekdays)];
  for (const weekday of unique) {
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      throw new RangeError(`Recurrence weekday must be 0-6: ${weekday}`);
    }
  }
  return unique.sort((a, b) => a - b);
}

function normalizeDayOfMonth(dayOfMonth: number | undefined): number | null {
  if (dayOfMonth === undefined) return null;
  if (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31) {
    throw new RangeError(`Recurrence dayOfMonth must be 1-31: ${dayOfMonth}`);
  }
  return dayOfMonth;
}

function addMonthsFromDay(key: LocalDateKey, months: number, dayOfMonth: number): LocalDateKey {
  const { year, month } = parseDateKey(key);
  const zeroBased = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(zeroBased / 12);
  const targetMonth = (zeroBased % 12) + 1;
  return formatDateKey(targetYear, targetMonth, Math.min(dayOfMonth, monthLength(targetYear, targetMonth)));
}

/**
 * The first occurrence strictly after `from`.
 *
 * Monthly rules keep their anchor day when `dayOfMonth` is set, so a task due on
 * the 31st goes Feb 28 → Mar 31 instead of drifting to the 28th forever. Weekly
 * rules with `weekdays` scan forward within the interval window.
 */
export function nextOccurrence(rule: RecurrenceRule, from: LocalDateKey): LocalDateKey {
  const interval = normalizeInterval(rule.interval);

  if (rule.frequency === 'daily') {
    return addDays(from, interval);
  }

  if (rule.frequency === 'weekly') {
    const weekdays = normalizeWeekdays(rule.weekdays);
    if (weekdays.length === 0) {
      return addDays(from, 7 * interval);
    }
    const windowDays = 7 * interval;
    for (let offset = 1; offset <= windowDays; offset += 1) {
      const candidate = addDays(from, offset);
      if (weekdays.includes(weekdayIndex(candidate))) return candidate;
    }
    // Unreachable: a full interval window always contains every weekday.
    throw new Error('No weekly occurrence found inside the interval window.');
  }

  const anchorDay = normalizeDayOfMonth(rule.dayOfMonth) ?? parseDateKey(from).day;
  return addMonthsFromDay(from, interval, anchorDay);
}

/** Idempotency key for one occurrence of a recurring task. */
export function occurrenceKey(taskId: string, dueDate: LocalDateKey): string {
  if (!taskId) throw new RangeError('Occurrence key needs a task id.');
  parseDateKey(dueDate);
  return `${taskId}@${dueDate}`;
}

export interface RecurrenceCompletionInput {
  taskId: string;
  dueDate: LocalDateKey | null;
  rule: RecurrenceRule | null;
  /** Occurrence keys already created, e.g. every task's `recurrenceSourceKey`. */
  spawnedOccurrenceKeys?: Iterable<string>;
}

export interface RecurrenceCompletionPlan {
  /** Key of the occurrence being completed; null for a non-recurring task. */
  occurrenceKey: string | null;
  /** Due date of the next occurrence; null when nothing more is scheduled. */
  nextDueDate: LocalDateKey | null;
  /** True only when a next occurrence should be created now. */
  shouldCreateNext: boolean;
  /** True when the next occurrence already exists (a repeated completion). */
  duplicate: boolean;
}

/**
 * Decides what a completion means for a recurring task. Deterministic: the same
 * input always yields the same plan, so a retried request cannot spawn a second
 * occurrence once the first one's key is recorded.
 */
export function planRecurrenceCompletion(input: RecurrenceCompletionInput): RecurrenceCompletionPlan {
  const { taskId, dueDate, rule, spawnedOccurrenceKeys } = input;
  if (!rule || !dueDate) {
    return { occurrenceKey: null, nextDueDate: null, shouldCreateNext: false, duplicate: false };
  }

  const completed = occurrenceKey(taskId, dueDate);
  const nextDueDate = nextOccurrence(rule, dueDate);
  const spawned = new Set(spawnedOccurrenceKeys ?? []);
  const duplicate = spawned.has(occurrenceKey(taskId, nextDueDate));

  return {
    occurrenceKey: completed,
    nextDueDate,
    shouldCreateNext: !duplicate,
    duplicate,
  };
}
