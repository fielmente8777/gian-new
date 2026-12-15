/** Calendar-date helpers for "YYYY-MM-DD" strings (property-local dates, no time of day). */
export class StayDates {
  static isDate(value: unknown): value is string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
  }

  static addDays(date: string, days: number): string {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }

  static nights(checkIn: string, checkOut: string): number {
    return Math.round((Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / 86_400_000);
  }

  /** Today's date where the hotel is (falls back to India time for an unknown zone). */
  static today(timezone: string, now: Date): string {
    const format = (tz: string) =>
      new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    try {
      return format(timezone || "Asia/Kolkata");
    } catch {
      return format("Asia/Kolkata");
    }
  }

  /** "Wed 9 Dec 2026", for the AI model to resolve "tomorrow" / "this Friday" against. */
  static label(date: string): string {
    return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  }
}
