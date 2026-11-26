/**
 * Time of day as fractional hours since midnight (0 ≤ h < 24), e.g. 0.5 = 00:30.
 * Values are kept to whole minutes.
 */

/** Accepts hours (number, may be fractional) or "HH:MM"; returns minute-precise hours in [0, 24), or null if invalid. */
export function parseHourOfDay(value: unknown): number | null {
  let minutes: number;
  if (typeof value === 'number' && Number.isFinite(value)) {
    minutes = Math.round(value * 60);
  } else if (typeof value === 'string') {
    const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(value.trim());
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h > 23 || min > 59) return null;
    minutes = h * 60 + min;
  } else {
    return null;
  }
  return (((minutes % 1440) + 1440) % 1440) / 60;
}

/** Current local time as fractional hours. */
export function hourOfDay(date: Date = new Date()): number {
  return date.getHours() + date.getMinutes() / 60;
}

/** True if `hour` is in [from, to), wrapping midnight when from > to. */
export function inHourWindow(from: number, to: number, hour: number): boolean {
  return from <= to ? hour >= from && hour < to : hour >= from || hour < to;
}

/** Formats fractional hours as "HH:MM". */
export function formatHourOfDay(hour: number): string {
  const total = Math.round(hour * 60);
  return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
