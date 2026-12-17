import type { BalanceAlert, BalanceAudience, BalanceForecast, CallingStore, CallingUser } from "../types/calling.types.js";
import { BalanceForecaster } from "./balance-forecast.js";

/** gian's numbers: warn 2 days before it runs out; ₹500 while there's no forecast yet. */
export const BALANCE_WARN_DAYS = 2;
export const BALANCE_LOW_AMOUNT = 500;
/** A reading older than this is too old to warn about (gian saves one every hour). */
const FRESH_MS = 3 * 3_600_000;
const HISTORY_MS = 7 * 86_400_000;
/** the access flag the dashboard uses for calling (pages/UserMgmt/userAccess.js: Exotel) */
const CALLING_SCOPE = "humanResourceManagement";

/**
 * The calling-balance pop-up (gian GET /api/v1/call/balance-alert). Built from gian's saved
 * balance readings, so it never calls Exotel itself. Admins get the amount and days left,
 * team members who can call only that calls will stop, everyone else `{ level: "none" }`.
 * Never fails: any problem answers "none", so the dashboard is never blocked by it.
 */
export class BalanceAlertService {
  private readonly forecaster = new BalanceForecaster(BALANCE_WARN_DAYS, BALANCE_LOW_AMOUNT);

  constructor(
    private readonly store: CallingStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async alertFor(ndid: string, email: string): Promise<BalanceAlert> {
    try {
      const audience = BalanceAlertService.audienceOf(await this.store.user(email));
      if (!audience) return { level: "none", audience: null };
      if (!(await this.store.connected(ndid))) return { level: "none", audience };

      const now = this.now();
      const readings = await this.store.readings(ndid, new Date(now.getTime() - HISTORY_MS));
      const latest = readings.at(-1);
      if (!latest || now.getTime() - latest.at.getTime() > FRESH_MS) return { level: "none", audience };

      const status = this.forecaster.compute(readings.slice(0, -1), latest);
      if (status.level === "ok") return { level: "ok", audience };
      return {
        level: status.level,
        audience,
        ...BalanceAlertService.text(status, audience),
        alertKey: `${status.level}:${BalanceAlertService.today(now)}`,
        ...(audience === "admin"
          ? {
              amount: status.amount,
              currency: "INR",
              daysLeft: status.daysLeft,
              runsOutAt: status.runsOutAt,
              rechargeUrl: "https://my.exotel.com/",
            }
          : {}),
      };
    } catch {
      return { level: "none", audience: null };
    }
  }

  static audienceOf(user: CallingUser | null): BalanceAudience | null {
    const truthy = (v: unknown) => String(v).toLowerCase() === "true";
    if (!user || user.isActive === false) return null;
    if (truthy(user.isAdmin)) return "admin";
    const scopes = [user.accessScope, ...(user.assigned_location ?? []).map((l) => l?.accessScope)];
    return scopes.some((s) => s && truthy(s[CALLING_SCOPE])) ? "caller" : null;
  }

  /** gian's wording, word for word. */
  static text(status: Pick<BalanceForecast, "level" | "amount" | "daysLeft">, audience: BalanceAudience) {
    const when = BalanceAlertService.when(status.daysLeft);
    if (audience === "admin") {
      const money = BalanceAlertService.money(status.amount);
      return status.level === "empty"
        ? {
            title: "Calling balance used up",
            message: `Your Exotel balance is ${money}. Calls from the dashboard and app will fail until you recharge.`,
          }
        : {
            title: "Calling balance is running low",
            message: when
              ? `${money} left, enough for ${when} at your current usage. Recharge your Exotel account to keep calling.`
              : `Only ${money} left. Recharge your Exotel account to keep calling.`,
          };
    }
    return status.level === "empty"
      ? {
          title: "Calling is paused",
          message: "The calling balance is used up, so calls cannot be made. Please ask your account admin to recharge.",
        }
      : {
          title: "Calling may stop soon",
          message: when
            ? `The calling balance will run out in ${when}. After that calls cannot be made. Please tell your account admin.`
            : "The calling balance is low, so calls may stop soon. Please tell your account admin.",
        };
  }

  private static when(daysLeft: number | null | undefined): string | null {
    if (daysLeft === null || daysLeft === undefined) return null;
    if (daysLeft < 1) return "less than a day";
    const days = Math.floor(daysLeft);
    return days === 1 ? "about 1 day" : `about ${days} days`;
  }

  private static money(amount: number): string {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(amount);
  }

  /** the day in India, so "once a day" matches the hotel's day */
  static today(now: Date): string {
    return new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  }
}
