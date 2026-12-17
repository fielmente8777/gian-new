/** Rates from 1 INR to other currencies, e.g. { USD: 0.012, EUR: 0.011 }. */
export type RateTable = Record<string, number>;
export type RateSource = () => Promise<RateTable>;

/** The currencies the engine offers in its currency menu. */
export const ENGINE_CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "AUD", "CAD", "SGD", "JPY", "CHF"] as const;

/** Used until the first live fetch works (approximate, December 2026). */
const FALLBACK: RateTable = { INR: 1, USD: 0.0118, EUR: 0.0101, GBP: 0.0088, AED: 0.0433, AUD: 0.0181, CAD: 0.0163, SGD: 0.0153, JPY: 1.78, CHF: 0.0094 };

/**
 * Exchange rates for the booking engine's "show prices in" menu. The engine charges in INR; these
 * rates only convert the prices a guest sees. Rates come from a free public feed, kept for 12 hours;
 * if the feed is down the last good table (or a fixed fallback) is served, so the engine never fails.
 */
export class CurrencyRatesService {
  private cache: { rates: RateTable; fetchedAt: number; live: boolean } | null = null;
  private pending: Promise<void> | null = null;

  constructor(
    private readonly source: RateSource = CurrencyRatesService.openErApi,
    private readonly now: () => Date = () => new Date(),
    private readonly maxAgeMs = 12 * 60 * 60_000,
  ) {}

  /** The public feed: open.er-api.com, no key needed. */
  static async openErApi(): Promise<RateTable> {
    const res = await fetch("https://open.er-api.com/v6/latest/INR", { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`rates feed answered ${res.status}`);
    const body = (await res.json()) as { result?: string; rates?: Record<string, unknown> };
    if (body.result !== "success" || !body.rates) throw new Error("rates feed gave no rates");
    return body.rates as RateTable;
  }

  async rates(): Promise<{ base: "INR"; rates: RateTable; updatedAt: string | null; live: boolean }> {
    const fresh = this.cache && this.now().getTime() - this.cache.fetchedAt < this.maxAgeMs;
    if (!fresh) await (this.pending ??= this.refresh().finally(() => (this.pending = null)));
    const cache = this.cache;
    const table = cache?.rates ?? FALLBACK;
    const rates: RateTable = {};
    for (const code of ENGINE_CURRENCIES) {
      const rate = code === "INR" ? 1 : table[code] ?? FALLBACK[code];
      if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) rates[code] = rate;
    }
    return { base: "INR", rates, updatedAt: cache?.live ? new Date(cache.fetchedAt).toISOString() : null, live: cache?.live ?? false };
  }

  private async refresh(): Promise<void> {
    try {
      const rates = await this.source();
      this.cache = { rates, fetchedAt: this.now().getTime(), live: true };
    } catch {
      // keep the last good table; try again in 30 minutes rather than on every request
      const fetchedAt = this.now().getTime() - this.maxAgeMs + 30 * 60_000;
      this.cache = this.cache ? { ...this.cache, fetchedAt } : { rates: FALLBACK, fetchedAt, live: false };
    }
  }
}
