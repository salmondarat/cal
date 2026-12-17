import { test } from 'node:test';
import assert from 'node:assert/strict';

// These assertions are only meaningful in a DST zone. Set before any Date use;
// node --test gives every test file its own process.
process.env.TZ = 'America/New_York';

import {
  addDays,
  addMinutesToTime,
  addMonths,
  combineLocalDateTime,
  compareDateKeys,
  dateKeyRange,
  dateKeyToLocalDate,
  daysBetween,
  endOfMonth,
  endOfWeek,
  formatDateKey,
  isAllDay,
  isDateKey,
  isTimeKey,
  isTimed,
  isoToDateKey,
  isoToTimeKey,
  localDateTimeToIso,
  minutesBetweenTimes,
  minutesOfDay,
  monthLength,
  parseDateKey,
  parseTimeKey,
  startOfMonth,
  startOfWeek,
  timeKeyFromMinutes,
  toDateKey,
  toTimeKey,
  validateDueDateTime,
  weekdayIndex,
} from '../src/workspace/dates.ts';

test('the DST zone is active for this test file', () => {
  assert.equal(new Date(2026, 2, 7, 12).getTimezoneOffset(), 300); // EST, UTC-5
  assert.equal(new Date(2026, 2, 8, 12).getTimezoneOffset(), 240); // EDT, UTC-4
  assert.equal(new Date(2026, 10, 1, 12).getTimezoneOffset(), 300); // EST after fall-back
  assert.equal(new Date(2026, 10, 1, 0, 30).getTimezoneOffset(), 240); // EDT before fall-back
});

test('spring-forward: day math and local midnights stay on the intended days', () => {
  assert.equal(addDays('2026-03-07', 1), '2026-03-08');
  assert.equal(addDays('2026-03-08', 1), '2026-03-09');
  assert.equal(addDays('2026-03-09', -1), '2026-03-08');

  // The transition day is 23 hours long, which is exactly what would break
  // naive `setDate(getDate() + 1)` arithmetic on a local Date.
  const springForward = dateKeyToLocalDate('2026-03-08');
  const nextDay = dateKeyToLocalDate('2026-03-09');
  assert.equal((nextDay.getTime() - springForward.getTime()) / 3_600_000, 23);

  // Wall-clock time keeps its meaning on the transition day.
  assert.equal(localDateTimeToIso('2026-03-07', '09:30'), '2026-03-07T14:30:00.000Z');
  assert.equal(localDateTimeToIso('2026-03-08', '09:30'), '2026-03-08T13:30:00.000Z');
  assert.equal(isoToTimeKey('2026-03-08T13:30:00.000Z'), '09:30');
  assert.equal(isoToDateKey('2026-03-08T13:30:00.000Z'), '2026-03-08');

  const localMidnight = dateKeyToLocalDate('2026-03-08');
  assert.equal(toDateKey(localMidnight), '2026-03-08');
  assert.equal(localMidnight.getHours(), 0);
});

test('fall-back: the 25-hour day still advances by exactly one key', () => {
  assert.equal(addDays('2026-10-31', 1), '2026-11-01');
  assert.equal(addDays('2026-11-01', 1), '2026-11-02');
  assert.equal(addDays('2026-11-02', -1), '2026-11-01');

  const fallBack = dateKeyToLocalDate('2026-11-01');
  const nextDay = dateKeyToLocalDate('2026-11-02');
  assert.equal((nextDay.getTime() - fallBack.getTime()) / 3_600_000, 25);

  // The repeated 01:30 hour round-trips to a key + time without drifting a day.
  const ambiguous = localDateTimeToIso('2026-11-01', '01:30');
  assert.equal(isoToDateKey(ambiguous), '2026-11-01');
  assert.equal(isoToTimeKey(ambiguous), '01:30');
});

test('month-end: day and month arithmetic clamp instead of overflowing', () => {
  assert.equal(addDays('2026-01-31', 1), '2026-02-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2024-02-28', 1), '2024-02-29');

  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2024-01-31', 1), '2024-02-29');
  assert.equal(addMonths('2026-08-31', 6), '2027-02-28');
  assert.equal(addMonths('2026-03-31', -1), '2026-02-28');
  assert.equal(addMonths('2026-11-15', 0), '2026-11-15');
  assert.equal(addMonths('2026-12-15', 1), '2027-01-15');

  assert.equal(monthLength(2026, 2), 28);
  assert.equal(monthLength(2024, 2), 29);
  assert.equal(monthLength(2026, 4), 30);

  assert.equal(startOfMonth('2026-02-17'), '2026-02-01');
  assert.equal(endOfMonth('2026-02-17'), '2026-02-28');
  assert.equal(endOfMonth('2024-02-17'), '2024-02-29');
});

test('local keys do not shift near midnight or take the UTC day', () => {
  preMidnight: {
    const lateEvening = new Date(2026, 10, 15, 23, 45);
    assert.equal(toDateKey(lateEvening), '2026-11-15');
    assert.equal(toTimeKey(lateEvening), '23:45');
  }
  earlyMorning: {
    const early = new Date(2026, 10, 16, 0, 5);
    assert.equal(toDateKey(early), '2026-11-16');
    assert.equal(toTimeKey(early), '00:05');
  }
  assert.equal(formatDateKey(2026, 1, 5), '2026-01-05');
});

test('week, range, and distance helpers agree with each other', () => {
  // 2026-11-15 is a Sunday.
  assert.equal(weekdayIndex('2026-11-15'), 0);
  assert.equal(startOfWeek('2026-11-15', 1), '2026-11-09');
  assert.equal(endOfWeek('2026-11-15', 1), '2026-11-15');
  assert.equal(startOfWeek('2026-11-15', 0), '2026-11-15');
  assert.equal(endOfWeek('2026-11-15', 0), '2026-11-21');

  assert.equal(daysBetween('2026-03-07', '2026-03-09'), 2);
  assert.equal(daysBetween('2026-11-01', '2026-10-31'), -1);
  assert.equal(compareDateKeys('2026-01-01', '2026-01-02'), -1);
  assert.equal(compareDateKeys('2026-01-02', '2026-01-02'), 0);

  assert.deepEqual(dateKeyRange('2026-03-07', '2026-03-09'), [
    '2026-03-07',
    '2026-03-08',
    '2026-03-09',
  ]);
  assert.deepEqual(dateKeyRange('2026-03-09', '2026-03-07'), []);
});

test('invalid keys are rejected instead of silently normalizing', () => {
  assert.equal(isDateKey('2026-02-28'), true);
  assert.equal(isDateKey('2024-02-29'), true);
  assert.equal(isDateKey('2026-02-29'), false);
  assert.equal(isDateKey('2026-13-01'), false);
  assert.equal(isDateKey('2026-00-10'), false);
  assert.equal(isDateKey('15/11/2026'), false);

  assert.throws(() => parseDateKey('2026-02-30'), RangeError);
  assert.throws(() => parseDateKey('not-a-date'), RangeError);
  assert.throws(() => addDays('2026-02-30', 1), RangeError);

  assert.equal(isTimeKey('00:00'), true);
  assert.equal(isTimeKey('23:59'), true);
  assert.equal(isTimeKey('24:00'), false);
  assert.equal(isTimeKey('9:30'), false);
  assert.throws(() => parseTimeKey('24:00'), RangeError);

  assert.throws(() => timeKeyFromMinutes(1440), RangeError);
  assert.throws(() => timeKeyFromMinutes(-1), RangeError);
});

test('time-of-day helpers cover the day boundary', () => {
  assert.equal(minutesOfDay('09:30'), 570);
  assert.equal(timeKeyFromMinutes(570), '09:30');
  assert.equal(timeKeyFromMinutes(0), '00:00');
  assert.equal(minutesBetweenTimes('09:00', '10:30'), 90);

  assert.deepEqual(addMinutesToTime('23:30', 45), { dateOffset: 1, time: '00:15' });
  assert.deepEqual(addMinutesToTime('09:00', -30), { dateOffset: 0, time: '08:30' });
  assert.deepEqual(addMinutesToTime('00:15', -30), { dateOffset: -1, time: '23:45' });
  assert.deepEqual(addMinutesToTime('09:00', 60), { dateOffset: 0, time: '10:00' });
});

test('all-day vs timed values and time-without-date validation', () => {
  assert.equal(isAllDay('2026-11-15', null), true);
  assert.equal(isTimed('2026-11-15', '09:00'), true);
  assert.equal(isAllDay(null, null), false);
  assert.equal(isTimed(null, '09:00'), false);

  assert.equal(validateDueDateTime('2026-11-15', null), null);
  assert.equal(validateDueDateTime('2026-11-15', '09:00'), null);
  assert.equal(validateDueDateTime(null, null), null);
  assert.match(validateDueDateTime(null, '09:00') ?? '', /needs a due date/);
  assert.match(validateDueDateTime('2026-02-30', null) ?? '', /not a valid local date/);
  assert.match(validateDueDateTime('2026-11-15', '24:00') ?? '', /not a valid local time/);
});

test('combining a key and a time produces the intended instant', () => {
  const combined = combineLocalDateTime('2026-11-15', '14:00');
  assert.equal(combined.getFullYear(), 2026);
  assert.equal(combined.getMonth(), 10);
  assert.equal(combined.getDate(), 15);
  assert.equal(combined.getHours(), 14);
  assert.equal(combined.getMinutes(), 0);
});
