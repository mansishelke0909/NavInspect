// Pure helpers for the date and time picker (no app imports, so unit tests can load them).
// Values are port local wall-clock times in the form "YYYY-MM-DD HH:MM"; no time zone conversion happens here.

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

export interface Parts { y: number; mo: number; d: number; h: number; mi: number } // mo is 1-12

const pad = (n: number) => String(n).padStart(2, "0");

export function toValue(p: Parts): string {
  return `${p.y}-${pad(p.mo)}-${pad(p.d)} ${pad(p.h)}:${pad(p.mi)}`;
}

export function fromValue(value: string): Parts | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  return { y, mo, d, h, mi };
}

export function daysInMonth(y: number, mo: number): number {
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

/** The weeks of a month, Monday first, with null for the blank cells before the 1st and after the last day. */
export function monthGrid(y: number, mo: number): (number | null)[][] {
  const lead = (new Date(Date.UTC(y, mo - 1, 1)).getUTCDay() + 6) % 7;
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth(y, mo) }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const weeks: (number | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

export function addMonths(y: number, mo: number, n: number): { y: number; mo: number } {
  const i = y * 12 + (mo - 1) + n;
  return { y: Math.floor(i / 12), mo: (i % 12) + 1 };
}

/** "2026-11-03 06:00" -> "Tue 3 Nov 2026, 06:00" */
export function describeValue(value: string): string | null {
  const p = fromValue(value);
  if (!p) return null;
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay()];
  return `${wd} ${p.d} ${MONTHS[p.mo - 1].slice(0, 3)} ${p.y}, ${pad(p.h)}:${pad(p.mi)}`;
}
