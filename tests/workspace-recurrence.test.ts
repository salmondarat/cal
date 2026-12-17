import { test } from 'node:test';
import assert from 'node:assert/strict';

// Recurrence must not drift across DST; assert inside a DST zone.
process.env.TZ = 'America/New_York';

import {
  nextOccurrence,
  occurrenceKey,
  planRecurrenceCompletion,
} from '../src/workspace/recurrence.ts';
import type { RecurrenceRule } from '../src/types/workspace.ts';

test('daily recurrence advances one local day, including across DST', () => {
  assert.equal(nextOccurrence({ frequency: 'daily' }, '2026-11-15'), '2026-11-16');
  assert.equal(nextOccurrence({ frequency: 'daily', interval: 3 }, '2026-11-15'), '2026-11-18');

  // Spring forward (2026-03-08) and fall back (2026-11-01) stay on the day grid.
  assert.equal(nextOccurrence({ frequency: 'daily' }, '2026-03-07'), '2026-03-08');
  assert.equal(nextOccurrence({ frequency: 'daily' }, '2026-03-08'), '2026-03-09');
  assert.equal(nextOccurrence({ frequency: 'daily' }, '2026-10-31'), '2026-11-01');
  assert.equal(nextOccurrence({ frequency: 'daily' }, '2026-11-01'), '2026-11-02');
});

test('weekly recurrence repeats the same weekday and honours the interval', () => {
  // 2026-11-15 is a Sunday.
  assert.equal(nextOccurrence({ frequency: 'weekly' }, '2026-11-15'), '2026-11-22');
  assert.equal(nextOccurrence({ frequency: 'weekly', interval: 2 }, '2026-11-15'), '2026-11-29');
  assert.equal(nextOccurrence({ frequency: 'weekly' }, '2026-11-29'), '2026-12-06');
});

test('weekly recurrence on selected weekdays picks the next matching day', () => {
  const monThu: RecurrenceRule = { frequency: 'weekly', weekdays: [1, 4] };
  // Wed 2026-11-11 → Thu 2026-11-12.
  assert.equal(nextOccurrence(monThu, '2026-11-11'), '2026-11-12');
  // Thu 2026-11-12 → Mon 2026-11-16.
  assert.equal(nextOccurrence(monThu, '2026-11-12'), '2026-11-16');
  // Fri 2026-11-13 → Mon 2026-11-16.
  assert.equal(nextOccurrence(monThu, '2026-11-13'), '2026-11-16');
  // A single weekday behaves like a weekly rule.
  assert.equal(nextOccurrence({ frequency: 'weekly', weekdays: [6] }, '2026-11-15'), '2026-11-21');
});

test('monthly recurrence clamps month-end and keeps its anchor day', () => {
  assert.equal(nextOccurrence({ frequency: 'monthly' }, '2026-11-15'), '2026-12-15');
  assert.equal(nextOccurrence({ frequency: 'monthly', interval: 2 }, '2026-11-15'), '2027-01-15');

  // Short months clamp; the anchor day is restored by the next long month.
  const monthEnd: RecurrenceRule = { frequency: 'monthly', dayOfMonth: 31 };
  assert.equal(nextOccurrence(monthEnd, '2026-01-31'), '2026-02-28');
  assert.equal(nextOccurrence(monthEnd, '2026-02-28'), '2026-03-31');
  assert.equal(nextOccurrence(monthEnd, '2024-01-31'), '2024-02-29');
  assert.equal(nextOccurrence(monthEnd, '2026-12-31'), '2027-01-31');

  // Without an explicit anchor the current day is the anchor.
  assert.equal(nextOccurrence({ frequency: 'monthly' }, '2026-01-31'), '2026-02-28');
});

test('monthly recurrence is stable across a DST month boundary', () => {
  assert.equal(nextOccurrence({ frequency: 'monthly' }, '2026-02-15'), '2026-03-15');
  assert.equal(nextOccurrence({ frequency: 'monthly' }, '2026-10-15'), '2026-11-15');
});

test('invalid rules are rejected instead of producing a surprise date', () => {
  assert.throws(() => nextOccurrence({ frequency: 'daily', interval: 0 }, '2026-11-15'), RangeError);
  assert.throws(() => nextOccurrence({ frequency: 'daily', interval: 1.5 }, '2026-11-15'), RangeError);
  assert.throws(() => nextOccurrence({ frequency: 'weekly', weekdays: [7] }, '2026-11-15'), RangeError);
  assert.throws(
    () => nextOccurrence({ frequency: 'monthly', dayOfMonth: 0 }, '2026-11-15'),
    RangeError,
  );
  assert.throws(() => nextOccurrence({ frequency: 'daily' }, '2026-02-30'), RangeError);
});

test('occurrence keys identify one task on one date', () => {
  assert.equal(occurrenceKey('task-1', '2026-11-15'), 'task-1@2026-11-15');
  assert.throws(() => occurrenceKey('', '2026-11-15'), RangeError);
  assert.throws(() => occurrenceKey('task-1', '2026-13-01'), RangeError);
});

test('completing a recurring task plans exactly one next occurrence', () => {
  const first = planRecurrenceCompletion({
    taskId: 'task-1',
    dueDate: '2026-11-15',
    rule: { frequency: 'daily' },
  });
  assert.deepEqual(first, {
    occurrenceKey: 'task-1@2026-11-15',
    nextDueDate: '2026-11-16',
    shouldCreateNext: true,
    duplicate: false,
  });

  // Retried completion: the next occurrence now exists, so nothing is created.
  const second = planRecurrenceCompletion({
    taskId: 'task-1',
    dueDate: '2026-11-15',
    rule: { frequency: 'daily' },
    spawnedOccurrenceKeys: ['task-1@2026-11-16'],
  });
  assert.equal(second.nextDueDate, '2026-11-16');
  assert.equal(second.shouldCreateNext, false);
  assert.equal(second.duplicate, true);
});

test('non-recurring or undated completions create nothing', () => {
  assert.deepEqual(
    planRecurrenceCompletion({ taskId: 'task-2', dueDate: '2026-11-15', rule: null }),
    { occurrenceKey: null, nextDueDate: null, shouldCreateNext: false, duplicate: false },
  );
  assert.deepEqual(
    planRecurrenceCompletion({
      taskId: 'task-2',
      dueDate: null,
      rule: { frequency: 'daily' },
    }),
    { occurrenceKey: null, nextDueDate: null, shouldCreateNext: false, duplicate: false },
  );
});
