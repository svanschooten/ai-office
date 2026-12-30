import { describe, expect, it } from 'vitest';
import { daysOf, timesOf } from '../src/commands/routine';

describe('when a routine runs, as typed', () => {
  it('takes days of the week and of the month', () => {
    expect(daysOf('day')).toEqual({});
    expect(daysOf('Weekday').weekdays).toHaveLength(5);
    expect(daysOf('mon, Thursday,monday')).toEqual({
      weekdays: ['monday', 'thursday'],
    });
    expect(daysOf('month')).toEqual({ monthDays: [1] });
    expect(daysOf('month=1,15')).toEqual({ monthDays: [1, 15] });
  });

  it('says what it does not know', () => {
    for (const wrong of ['', 'm', 'someday', 'monday,x']) {
      expect(() => daysOf(wrong), wrong).toThrow('monday,thursday');
    }
    expect(() => daysOf('month=32')).toThrow('from 1 to 31');
    for (const wrong of ['', '24:00', '8', '08:00,noon']) {
      expect(() => timesOf(wrong), wrong).toThrow('such as 08:00');
    }
  });

  it('takes times with or without the zero', () => {
    expect(timesOf('8:00, 13:30,08:00')).toEqual(['08:00', '13:30']);
  });
});
