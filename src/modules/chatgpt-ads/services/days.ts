import type { DateRange } from "../types/chatgpt-ads.types.js";

const DAY_MS = 86_400_000;

/** Plain calendar days as "YYYY-MM-DD", with no timezone of their own. */
export class Days {
  static add(day: string, days: number): string {
    return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
  }

  static count({ start, end }: DateRange): number {
    return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS) + 1;
  }

  /** The same number of days just before the range, to compare with. */
  static before(range: DateRange): DateRange {
    return { start: Days.add(range.start, -Days.count(range)), end: Days.add(range.start, -1) };
  }

  /** The range cut into parts of at most `size` days, oldest first. */
  static windows(range: DateRange, size: number): DateRange[] {
    const parts: DateRange[] = [];
    for (let start = range.start; start <= range.end; start = Days.add(start, size)) {
      const end = Days.add(start, size - 1);
      parts.push({ start, end: end < range.end ? end : range.end });
    }
    return parts;
  }
}
