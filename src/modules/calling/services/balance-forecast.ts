import type { BalanceForecast, BalanceLevel, BalanceReading } from "../types/calling.types.js";

const DAY_MS = 86_400_000;
const WINDOW_MS = 7 * DAY_MS;
const MIN_HISTORY_MS = 12 * 3_600_000;

/**
 * When the Exotel wallet runs out (gian's ExotelBalanceForecast, same numbers):
 *   daily spend = money spent in the last 7 days / days covered by the readings
 *   days left   = balance / daily spend
 * Only drops count as spending (a recharge is ignored). With under 12 hours of readings there
 * is no forecast and a fixed low amount is used instead.
 */
export class BalanceForecaster {
  constructor(
    private readonly warnDays: number,
    private readonly fallbackLowAmount: number,
  ) {}

  compute(readings: BalanceReading[], current: BalanceReading): BalanceForecast {
    const dailySpend = this.dailySpend(readings, current);
    const amount = current.amount;
    const daysLeft = dailySpend && amount > 0 ? amount / dailySpend : null;

    let level: BalanceLevel = "ok";
    if (amount <= 0) level = "empty";
    else if (daysLeft !== null) level = daysLeft <= this.warnDays ? "low" : "ok";
    else if (amount < this.fallbackLowAmount) level = "low";

    return {
      level,
      amount,
      dailySpend: dailySpend ? Math.round(dailySpend * 100) / 100 : null,
      daysLeft: daysLeft === null ? null : Math.round(daysLeft * 10) / 10,
      runsOutAt: daysLeft === null ? null : new Date(current.at.getTime() + daysLeft * DAY_MS).toISOString(),
    };
  }

  private dailySpend(readings: BalanceReading[], current: BalanceReading): number | null {
    const since = current.at.getTime() - WINDOW_MS;
    const series = [...readings.filter((r) => r.at.getTime() >= since && r.at <= current.at), current].sort(
      (a, b) => a.at.getTime() - b.at.getTime(),
    );
    if (series.length < 2) return null;
    const spanMs = series[series.length - 1]!.at.getTime() - series[0]!.at.getTime();
    if (spanMs < MIN_HISTORY_MS) return null;
    let spent = 0;
    for (let i = 1; i < series.length; i++) {
      const drop = series[i - 1]!.amount - series[i]!.amount;
      if (drop > 0) spent += drop;
    }
    return spent > 0 ? spent / (spanMs / DAY_MS) : null;
  }
}
