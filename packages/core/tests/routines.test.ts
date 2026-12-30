import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { describeSchedule, nextTime, type Schedule } from '../src/routines';

describe('when a routine runs', () => {
  const zone = process.env['TZ'];
  beforeEach(() => {
    process.env['TZ'] = 'Europe/Amsterdam';
  });
  afterEach(() => {
    if (zone === undefined) delete process.env['TZ'];
    else process.env['TZ'] = zone;
  });
  /** From one local time to the next, as `YYYY-MM-DD HH:MM`. */
  const next = (schedule: Schedule, from: string) => {
    const at = nextTime(schedule, new Date(from.replace(' ', 'T')));
    const two = (n: number) => String(n).padStart(2, '0');
    return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
  };

  it('is the first time after now, today or on a later day', () => {
    const daily = { at: ['13:30', '08:00'] };
    expect(next(daily, '2026-12-30 07:59')).toBe('2026-12-30 08:00');
    // Not the same minute again
    expect(next(daily, '2026-12-30 08:00')).toBe('2026-12-30 13:30');
    expect(next(daily, '2026-12-31 13:30')).toBe('2027-01-01 08:00');
  });

  it('keeps to the days of the week', () => {
    const days: Schedule = { at: ['08:00'], weekdays: ['thursday', 'monday'] };
    // A Wednesday
    expect(next(days, '2026-12-30 09:00')).toBe('2026-12-31 08:00');
    expect(next(days, '2026-12-31 08:00')).toBe('2027-01-04 08:00');
  });

  it('takes the last day of a month that is too short', () => {
    const last = { at: ['08:00'], monthDays: [31] };
    expect(next(last, '2027-01-31 08:00')).toBe('2027-02-28 08:00');
    expect(next(last, '2027-02-28 08:00')).toBe('2027-03-31 08:00');
    expect(next(last, '2027-03-31 08:00')).toBe('2027-04-30 08:00');
    const more = { at: ['08:00'], monthDays: [1, 15] };
    expect(next(more, '2027-01-02 08:00')).toBe('2027-01-15 08:00');
  });

  it('stays at the same time by the clock when that changes', () => {
    const daily = { at: ['08:00'] };
    expect(next(daily, '2027-03-27 09:00')).toBe('2027-03-28 08:00');
    expect(next(daily, '2027-10-30 09:00')).toBe('2027-10-31 08:00');
    // 02:30 isn't there that night, and is there twice in autumn
    const night = { at: ['02:30'] };
    expect(next(night, '2027-03-27 09:00')).toBe('2027-03-28 03:30');
    const first = nextTime(night, new Date('2027-10-30T09:00'));
    expect(nextTime(night, first).getDate()).toBe(1);
  });

  it('is said in words, from Monday on', () => {
    expect(describeSchedule({ at: ['08:00'] })).toBe('Every day at 08:00');
    expect(
      describeSchedule({
        at: ['13:30', '08:00'],
        weekdays: ['sunday', 'monday', 'friday'],
      })
    ).toBe('Monday, Friday and Sunday at 08:00 and 13:30');
    expect(describeSchedule({ at: ['08:00'], monthDays: [15, 1] })).toBe(
      'Day 1 and 15 of the month at 08:00'
    );
  });
});
