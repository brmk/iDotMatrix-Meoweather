import { describe, expect, it } from 'vitest';

import { formatHourOfDay, hourOfDay, inHourWindow, parseHourOfDay } from './time-of-day.js';

describe('parseHourOfDay', () => {
  it('accepts whole and fractional hours', () => {
    expect(parseHourOfDay(1)).toBe(1);
    expect(parseHourOfDay(0.5)).toBe(0.5);
    expect(parseHourOfDay(24)).toBe(0);
  });

  it('accepts HH:MM and HH:MM:SS strings', () => {
    expect(parseHourOfDay('00:30')).toBe(0.5);
    expect(parseHourOfDay('7:45')).toBe(7.75);
    expect(parseHourOfDay('23:15:00')).toBe(23.25);
  });

  it('rounds to whole minutes', () => {
    expect(parseHourOfDay(1 / 3)).toBe(20 / 60);
  });

  it('rejects invalid values', () => {
    expect(parseHourOfDay('24:00')).toBeNull();
    expect(parseHourOfDay('12:60')).toBeNull();
    expect(parseHourOfDay('noon')).toBeNull();
    expect(parseHourOfDay(null)).toBeNull();
    expect(parseHourOfDay(Number.NaN)).toBeNull();
  });
});

describe('inHourWindow', () => {
  it('handles a same-day window', () => {
    expect(inHourWindow(1, 9, 0.99)).toBe(false);
    expect(inHourWindow(1, 9, 1)).toBe(true);
    expect(inHourWindow(1, 9, 9)).toBe(false);
  });

  it('handles minute boundaries and midnight wrap', () => {
    expect(inHourWindow(23.5, 0.5, 23.49)).toBe(false);
    expect(inHourWindow(23.5, 0.5, 23.5)).toBe(true);
    expect(inHourWindow(23.5, 0.5, 0.25)).toBe(true);
    expect(inHourWindow(23.5, 0.5, 0.5)).toBe(false);
  });
});

describe('hourOfDay / formatHourOfDay', () => {
  it('converts local time to fractional hours', () => {
    expect(hourOfDay(new Date(2026, 0, 1, 0, 30))).toBe(0.5);
  });

  it('formats fractional hours as HH:MM', () => {
    expect(formatHourOfDay(0.5)).toBe('00:30');
    expect(formatHourOfDay(7.75)).toBe('07:45');
    expect(formatHourOfDay(9)).toBe('09:00');
  });
});
