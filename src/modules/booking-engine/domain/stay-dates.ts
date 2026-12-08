import type { ISODate } from "../types/engine.types.js";

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Calendar dates "YYYY-MM-DD" in the property's time zone. A stay is a list of nights; the
 * check-out date is never charged. All maths runs on UTC midnights, so a night never moves.
 * Same rules as the engine's src/lib/dates.ts.
 */
export class StayDates {
  static isDate(value: unknown): value is ISODate {
    if (typeof value !== "string") return false;
    const m = ISO_RE.exec(value);
    if (!m) return false;
    const d = StayDates.utc(value);
    return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() + 1 === Number(m[2]) && d.getUTCDate() === Number(m[3]);
  }

  static today(timeZone: string, now: Date): ISODate {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  }

  static addDays(iso: ISODate, days: number): ISODate {
    return new Date(StayDates.utc(iso).getTime() + days * DAY_MS).toISOString().slice(0, 10);
  }

  static nights(checkIn: ISODate, checkOut: ISODate): number {
    return Math.round((StayDates.utc(checkOut).getTime() - StayDates.utc(checkIn).getTime()) / DAY_MS);
  }

  /** The charged nights: check-in up to, not including, check-out. */
  static stayNights(checkIn: ISODate, checkOut: ISODate): ISODate[] {
    return Array.from({ length: Math.max(0, StayDates.nights(checkIn, checkOut)) }, (_, i) => StayDates.addDays(checkIn, i));
  }

  /** Saturday or Sunday, nexon's weekend (Python weekday() 5 and 6). */
  static isWeekend(iso: ISODate): boolean {
    const day = StayDates.utc(iso).getUTCDay();
    return day === 0 || day === 6;
  }

  /** "10–12 Dec 2026" */
  static range(checkIn: ISODate, checkOut: ISODate): string {
    const a = StayDates.utc(checkIn);
    const b = StayDates.utc(checkOut);
    const full = (d: Date) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    if (a.getUTCFullYear() !== b.getUTCFullYear()) return `${full(a)} – ${full(b)}`;
    if (a.getUTCMonth() === b.getUTCMonth()) return `${a.getUTCDate()}–${full(b)}`;
    return `${a.getUTCDate()} ${MONTHS[a.getUTCMonth()]} – ${full(b)}`;
  }

  private static utc(iso: ISODate): Date {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(Date.UTC(y!, m! - 1, d!));
  }
}
