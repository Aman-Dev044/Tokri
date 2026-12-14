/**
 * The store floor runs on Indian time: "today", "this month" and a leave
 * date are IST calendar days, whatever the server's own zone is.
 */
const IST_OFFSET_MS = 330 * 60_000;

/** `YYYY-MM-DD` of `at` in IST. */
export const istDay = (at: Date = new Date()): string =>
  new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

/** `YYYY-MM` of `at` in IST. */
export const istMonth = (at: Date = new Date()): string => istDay(at).slice(0, 7);

/** The instant an IST calendar day starts. */
export const istDayStart = (day: string): Date => new Date(`${day}T00:00:00+05:30`);

/** [start, end) of an IST day. */
export function istDayRange(day: string): [Date, Date] {
  const start = istDayStart(day);
  return [start, new Date(start.getTime() + 86_400_000)];
}

/** [start, end) of an IST month. */
export function istMonthRange(month: string): [Date, Date] {
  const [year, mon] = month.split('-').map(Number);
  const next = mon === 12 ? `${year + 1}-01` : `${year}-${String(mon + 1).padStart(2, '0')}`;
  return [istDayStart(`${month}-01`), istDayStart(`${next}-01`)];
}
