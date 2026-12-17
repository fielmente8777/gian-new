/** India time, where every Eazotel property is: +05:30, no daylight saving. */
const IST_OFFSET = "+05:30";
const DAY_MS = 86_400_000;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The hotel's check-out time when it has none saved (the booking engine's default). */
export const DEFAULT_CHECKOUT_TIME = "11:00";

/** What a stay window is worked out from: the booking as nexon stores it. */
export interface StayFacts {
  checkIn: string;
  checkOut: string;
  cancelled: boolean;
  checkedIn: boolean;
  checkedOut: boolean;
}

/**
 * When a guest may use the GRM site for a booking: from the start of the check-in day (or as
 * soon as the hotel checks them in, if earlier) until the hotel's check-out time on the check-out
 * day, India time. It is worked out from the booking each time, so a stay the front desk extends
 * is followed at once, and a guest the hotel checks out (or a cancelled booking) is out at once.
 */
export class StayWindow {
  private constructor(
    /** ms since 1970 */
    readonly startsAt: number,
    readonly endsAt: number,
    readonly checkOutTime: string,
    private readonly facts: StayFacts,
  ) {}

  static of(facts: StayFacts, checkOutTime: string | null | undefined): StayWindow | null {
    if (!StayWindow.isDay(facts.checkIn) || !StayWindow.isDay(facts.checkOut) || facts.checkOut < facts.checkIn) return null;
    const time = checkOutTime && HHMM.test(checkOutTime) ? checkOutTime : DEFAULT_CHECKOUT_TIME;
    const startsAt = Date.parse(`${facts.checkIn}T00:00:00${IST_OFFSET}`);
    const endsAt = Date.parse(`${facts.checkOut}T${time}:00${IST_OFFSET}`);
    return new StayWindow(startsAt, endsAt, time, facts);
  }

  /** "before" the stay, "staying", or "ended" (past check-out time, checked out, or cancelled) */
  state(now: Date): "before" | "staying" | "ended" {
    if (this.facts.cancelled || this.facts.checkedOut) return "ended";
    const t = now.getTime();
    if (t >= this.endsAt) return "ended";
    // the hotel checking a guest in early opens the site early too
    if (t < this.startsAt && !this.facts.checkedIn) return "before";
    return "staying";
  }

  /** the day as India writes it, "YYYY-MM-DD" */
  static today(now: Date): string {
    return new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  }

  static addDays(day: string, n: number): string {
    return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
  }

  private static isDay(v: unknown): v is string {
    return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
  }
}
