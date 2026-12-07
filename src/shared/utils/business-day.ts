/**
 * Calendar days as the hotels live them: India time (UTC+05:30, no daylight saving). "Today",
 * "from 2026-12-01 to 2026-12-07" and daily charts all count by this day, never by the server's
 * clock (Render runs in UTC, so a lead at 1 am IST would otherwise land on the day before).
 */
export class BusinessDay {
  static readonly TIMEZONE = "Asia/Kolkata";
  private static readonly OFFSET_MS = 330 * 60_000;
  private static readonly DAY_MS = 86_400_000;

  /** "YYYY-MM-DD" of the business day `date` falls on. */
  static of(date: Date): string {
    return new Date(date.getTime() + BusinessDay.OFFSET_MS).toISOString().slice(0, 10);
  }

  /** First and last millisecond of a business day ("YYYY-MM-DD"). */
  static range(day: string): { start: Date; end: Date } {
    const start = new Date(Date.parse(`${day}T00:00:00.000Z`) - BusinessDay.OFFSET_MS);
    return { start, end: new Date(start.getTime() + BusinessDay.DAY_MS - 1) };
  }

  /** From the start of `fromDay` to the end of `toDay` (both "YYYY-MM-DD"). */
  static between(fromDay: string, toDay: string): { start: Date; end: Date } {
    return { start: BusinessDay.range(fromDay).start, end: BusinessDay.range(toDay).end };
  }

  /** Today, as a range. */
  static today(now = new Date()): { start: Date; end: Date } {
    return BusinessDay.range(BusinessDay.of(now));
  }

  /** The `days` business days up to and including today, e.g. 7 = today and the 6 before. */
  static lastDays(days: number, now = new Date()): { start: Date; end: Date } {
    const today = BusinessDay.today(now);
    return { start: new Date(today.start.getTime() - (days - 1) * BusinessDay.DAY_MS), end: today.end };
  }
}
