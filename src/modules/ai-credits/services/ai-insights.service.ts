import type { CreditCatalogueStore, PoolStateStore } from "../types/ai-credits.types.js";
import type {
  AdoptionView,
  AiInsightsStore,
  ClientAdoption,
  ClientInsight,
  ClientProfit,
  FeatureAdoption,
  FeatureCosts,
  InsightRates,
  ModelRate,
  ProfitView,
} from "../types/ai-insights.types.js";
import { CostShare, ProfitBook, Tally } from "./profit-book.js";

const DAY_MS = 86_400_000;
const DISPLAY_CACHE_MS = 10 * 60_000;
/** the WhatsApp AI reply services: what "about N replies" on a package counts */
const REPLY_SERVICES = new Set(["whatsapp_ai", "whatsapp_ai_agent"]);

/** What one WhatsApp AI reply really costs us, for the recharge packages' "about N replies". */
export interface ReplyCost {
  /** ₹ of AI cost per reply */
  costPerReply: number;
  /** tokens per ₹ of AI cost */
  tokensPerCostRupee: number;
}

const round = (n: number, places = 2) => Number(n.toFixed(places));

/**
 * Profit and adoption of AI over every client, and one client in detail.
 *
 * Cost: each day's OpenAI bill per model is shared over that day's calls by tokens (CostShare), so
 * every client, feature, day and month adds up to the real bill. Other providers cost what gian
 * worked out from its own price table.
 *
 * Charged: what hotels' wallets were charged (aiusagelogs), ₹ for ₹. Profit = charged − cost.
 *
 * Free trial: before the console's "charging started on" day (pool settings chargingFrom), AI was
 * free for hotels. Its cost is kept apart from the profit of paid use, so the screens can say
 * "₹X was the free trial" instead of showing the trial as a loss on sales.
 */
export class AiInsightsService {
  /** used when no ₹ per $ is set in the console, and said so on the screen */
  static readonly ASSUMED_USD_INR = 88;

  private replyCache: { at: number; value: ReplyCost | null } | null = null;

  constructor(
    private readonly store: AiInsightsStore,
    private readonly catalogue: CreditCatalogueStore,
    private readonly poolState: PoolStateStore,
  ) {}

  static window(days: number, now: Date) {
    const to = now;
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - (days - 1) * DAY_MS);
    const dates: string[] = [];
    for (let t = from.getTime(); t <= to.getTime(); t += DAY_MS) dates.push(new Date(t).toISOString().slice(0, 10));
    return { from, to, fromDay: dates[0]!, toDay: dates.at(-1)!, dates };
  }

  async rates(): Promise<InsightRates> {
    const [credits, pool] = await Promise.all([this.catalogue.getSettings(), this.poolState.getSettings()]);
    const set = credits.usdInrRate ?? pool.usdInrRate;
    return {
      usdInrRate: set ?? AiInsightsService.ASSUMED_USD_INR,
      rateAssumed: set == null,
      rateUpdatedAt: pool.usdInrRateUpdatedAt ?? null,
      pricingMode: credits.pricingMode,
      marginMultiplier: credits.marginMultiplier,
      chargingFrom: pool.chargingFrom ?? null,
    };
  }

  /** Money in, AI cost and profit over the last `days` days: in total, per phase, client, feature, day and month. */
  async profit(days: number, now: Date): Promise<ProfitView> {
    const { from, to, fromDay, toDay, dates } = AiInsightsService.window(days, now);
    const [calls, charges, billed, paid, free, rates] = await Promise.all([
      this.store.callDays(from, to),
      this.store.chargeDays(from, to),
      this.store.billedDays(fromDay, toDay),
      this.store.paid(from, to),
      this.store.freeCredits(from, to),
      this.rates(),
    ]);
    const share = new CostShare(billed, calls, rates.usdInrRate);
    const book = new ProfitBook(share, rates.chargingFrom, rates.marginMultiplier, dates);
    for (const c of calls) book.call(c);
    for (const ch of charges) book.charge(ch);
    book.addUnshared();

    const paidBy = new Map<string, number>();
    for (const p of paid) paidBy.set(p.ndid, (paidBy.get(p.ndid) ?? 0) + p.taxablePaise / 100);
    const ndids = new Set([...book.clients.keys(), ...paidBy.keys(), ...free.keys()]);
    const hasCharging = book.phase("charging") !== null;
    const clients: ClientProfit[] = [...ndids].map((ndid) => {
      const t = book.clients.get(ndid);
      return {
        ndid,
        hotelName: null,
        ...book.row(t?.all ?? new Tally()),
        paid: round(paidBy.get(ndid) ?? 0),
        freeCredits: round(free.get(ndid) ?? 0),
        freeCost: round(t?.free.cost ?? 0),
        chargingProfit: hasCharging ? book.row(t?.charging ?? new Tally()).profit : null,
      };
    });

    const totals = book.row(book.total);
    const clientCost = clients.reduce((sum, c) => sum + c.cost, 0);
    const packages = new Map<string, { packageName: string; count: number; paid: number; credits: number }>();
    for (const p of paid) {
      const row = packages.get(p.packageName) ?? { packageName: p.packageName, count: 0, paid: 0, credits: 0 };
      row.count += p.count;
      row.paid += p.taxablePaise / 100;
      row.credits += p.credits;
      packages.set(p.packageName, row);
    }
    const paidTotal = paid.reduce((sum, p) => sum + p.taxablePaise, 0) / 100;
    const grossTotal = paid.reduce((sum, p) => sum + p.totalPaise, 0) / 100;

    return {
      ...rates,
      days,
      from,
      to,
      totals: {
        ...totals,
        paid: round(paidTotal),
        gstCollected: round(grossTotal - paidTotal),
        recharges: paid.reduce((sum, p) => sum + p.count, 0),
        freeCredits: round([...free.values()].reduce((sum, n) => sum + n, 0)),
        billed: round(share.billedUsd * rates.usdInrRate),
        billedUsd: round(share.billedUsd, 4),
        otherProviders: book.priced,
        estimated: book.estimated,
        unattributed: round(Math.max(0, totals.cost - clientCost)),
        clients: book.clients.size,
      },
      phases: { free: book.phase("free"), charging: book.phase("charging") },
      clients: clients.sort((a, b) => b.cost - a.cost || b.charged - a.charged || b.paid - a.paid),
      services: book.serviceRows(),
      packages: [...packages.values()].map((p) => ({ ...p, paid: round(p.paid) })).sort((a, b) => b.paid - a.paid),
      daily: book.daily(),
      monthly: book.monthly(),
    };
  }

  /** One client: what its AI use cost us, what it was charged, per phase, feature, model, day and month. */
  async client(ndid: string, days: number, now: Date): Promise<ClientInsight> {
    const { from, to, fromDay, toDay, dates } = AiInsightsService.window(days, now);
    const [calls, tokens, charges, billed, paid, free, first, rates] = await Promise.all([
      this.store.callDays(from, to, ndid),
      this.store.modelTokenDays(from, to),
      this.store.chargeDays(from, to, ndid),
      this.store.billedDays(fromDay, toDay),
      this.store.paid(from, to, ndid),
      this.store.freeCredits(from, to),
      this.store.firstCalls([ndid]),
      this.rates(),
    ]);
    const share = new CostShare(billed, tokens, rates.usdInrRate);
    const book = new ProfitBook(share, rates.chargingFrom, rates.marginMultiplier, dates);
    for (const c of calls) book.call(c);
    for (const ch of charges) book.charge(ch);
    // no addUnshared: the bill no call explains isn't this client's
    const lastAt = calls.reduce<Date | null>((last, c) => (c.lastAt && (!last || c.lastAt > last) ? c.lastAt : last), null);
    return {
      ...rates,
      ndid,
      hotelName: null,
      days,
      from,
      to,
      totals: {
        ...book.row(book.total),
        inputTokens: book.total.inputTokens,
        outputTokens: book.total.outputTokens,
        paid: round(paid.reduce((sum, p) => sum + p.taxablePaise, 0) / 100),
        recharges: paid.reduce((sum, p) => sum + p.count, 0),
        freeCredits: round(free.get(ndid) ?? 0),
        estimated: book.estimated,
      },
      phases: { free: book.phase("free"), charging: book.phase("charging") },
      services: book.serviceRows(),
      models: book.modelRows(),
      daily: book.daily(),
      monthly: book.monthly(),
      firstAt: first.get(ndid) ?? null,
      lastAt,
    };
  }

  /** Each feature, provider and model of the period with its real cost (₹ and $), for the Usage screen. */
  async featureCosts(days: number, now: Date): Promise<FeatureCosts> {
    const { from, to, fromDay, toDay, dates } = AiInsightsService.window(days, now);
    const [calls, billed, rates] = await Promise.all([
      this.store.callDays(from, to),
      this.store.billedDays(fromDay, toDay),
      this.rates(),
    ]);
    const book = new ProfitBook(new CostShare(billed, calls, rates.usdInrRate), rates.chargingFrom, rates.marginMultiplier, dates);
    for (const c of calls) book.call(c);
    return { ...rates, models: book.modelRows() };
  }

  /** What OpenAI really charged per model (bill ÷ tokens), for the Pricing screen's "use the real price". */
  async modelRates(days: number, now: Date): Promise<ModelRate[]> {
    const { from, to, fromDay, toDay } = AiInsightsService.window(days, now);
    const [calls, billed] = await Promise.all([this.store.callDays(from, to), this.store.billedDays(fromDay, toDay)]);
    const share = new CostShare(billed, calls, 1);
    return [...share.periodModels(calls).entries()]
      .map(([model, m]) => ({
        model,
        names: [...m.names].sort(),
        billedUsd: round(m.usd, 4),
        tokens: m.tokens,
        calls: m.calls,
        usdPer1M: m.tokens > 0 && m.usd > 0 ? round((m.usd / m.tokens) * 1_000_000, 4) : null,
      }))
      .filter((m) => m.billedUsd > 0 || m.tokens > 0)
      .sort((a, b) => b.billedUsd - a.billedUsd);
  }

  /** Who uses AI and how: in total, per feature, per client and per day. `totalClients`: every client not in the trash. */
  async adoption(days: number, now: Date, totalClients: number): Promise<AdoptionView> {
    const { from, to, fromDay, toDay, dates } = AiInsightsService.window(days, now);
    const week = new Date(now.getTime() - 7 * DAY_MS);
    const [calls, charges, billed, daily, paid, rates] = await Promise.all([
      this.store.callDays(from, to),
      this.store.chargeDays(from, to),
      this.store.billedDays(fromDay, toDay),
      this.store.activeDays(from, to),
      this.store.paid(from, to),
      this.rates(),
    ]);
    const book = new ProfitBook(new CostShare(billed, calls, rates.usdInrRate), rates.chargingFrom, rates.marginMultiplier, dates);
    for (const c of calls) book.call(c);
    for (const ch of charges) book.charge(ch);

    const features = new Map<string, Omit<FeatureAdoption, "clients"> & { set: Set<string> }>();
    const clients = new Map<string, { set: Set<string>; lastAt: Date | null }>();
    for (const c of calls) {
      const f = features.get(c.service) ?? {
        service: c.service,
        calls: 0,
        failed: 0,
        cost: 0,
        costUsd: 0,
        charged: 0,
        lastAt: null,
        set: new Set<string>(),
      };
      f.calls += c.calls;
      f.failed += c.failed;
      if (c.lastAt && (!f.lastAt || c.lastAt > f.lastAt)) f.lastAt = c.lastAt;
      if (c.tenantId) f.set.add(c.tenantId);
      features.set(c.service, f);
      if (!c.tenantId) continue;
      const r = clients.get(c.tenantId) ?? { set: new Set<string>(), lastAt: null };
      r.set.add(c.service);
      if (c.lastAt && (!r.lastAt || c.lastAt > r.lastAt)) r.lastAt = c.lastAt;
      clients.set(c.tenantId, r);
    }
    for (const s of book.serviceRows()) {
      const f = features.get(s.service);
      if (!f) continue;
      f.cost = s.cost;
      f.costUsd = s.costUsd;
      f.charged = s.charged;
    }
    const first = await this.store.firstCalls([...clients.keys()]);
    const using = [...clients.entries()].map(([ndid, r]): ClientAdoption => {
      const t = book.row(book.clients.get(ndid)!.all);
      return {
        ndid,
        hotelName: null,
        services: [...r.set].sort(),
        calls: t.calls,
        failed: t.failed,
        tokens: t.tokens,
        cost: t.cost,
        costUsd: t.costUsd,
        charged: t.charged,
        atMargin: t.atMargin,
        firstAt: first.get(ndid) ?? null,
        lastAt: r.lastAt,
      };
    });
    const sum = (key: "cost" | "costUsd" | "charged") => using.reduce((s, c) => s + c[key], 0);
    return {
      ...rates,
      days,
      from,
      to,
      totals: {
        clients: totalClients,
        usingAi: using.length,
        adoptionPct: totalClients > 0 ? round((using.length / totalClients) * 100, 1) : null,
        active7: using.filter((c) => c.lastAt && c.lastAt >= week).length,
        newInPeriod: using.filter((c) => c.firstAt && c.firstAt >= from).length,
        paying: new Set(paid.map((p) => p.ndid)).size,
        calls: calls.reduce((s, c) => s + c.calls, 0),
        failed: calls.reduce((s, c) => s + c.failed, 0),
        cost: round(sum("cost")),
        costUsd: round(sum("costUsd"), 4),
        charged: round(sum("charged")),
      },
      features: [...features.values()]
        .map(({ set, ...f }) => ({ ...f, clients: set.size }))
        .sort((a, b) => b.clients - a.clients || b.calls - a.calls),
      clients: using.sort((a, b) => b.cost - a.cost || b.calls - a.calls),
      daily,
    };
  }

  /**
   * What a WhatsApp AI reply really cost over the last 30 days (₹ per reply, tokens per ₹),
   * for the recharge packages' "about N replies" in cost + margin mode. null without data.
   * Kept 10 minutes.
   */
  async replyCost(now: Date): Promise<ReplyCost | null> {
    if (this.replyCache && now.getTime() - this.replyCache.at < DISPLAY_CACHE_MS) return this.replyCache.value;
    const { from, to, fromDay, toDay, dates } = AiInsightsService.window(30, now);
    const [calls, charges, billed, rates] = await Promise.all([
      this.store.callDays(from, to),
      this.store.chargeDays(from, to),
      this.store.billedDays(fromDay, toDay),
      this.rates(),
    ]);
    const book = new ProfitBook(new CostShare(billed, calls, rates.usdInrRate), null, 1, dates);
    let cost = 0;
    let tokens = 0;
    for (const c of calls) {
      if (!REPLY_SERVICES.has(c.service)) continue;
      cost += book.call(c).inr;
      tokens += c.tokens;
    }
    const replies = charges.filter((c) => REPLY_SERVICES.has(c.service)).reduce((sum, c) => sum + c.uses - c.failed, 0);
    const value =
      replies > 0 && cost > 0 ? { costPerReply: round(cost / replies, 4), tokensPerCostRupee: Math.round(tokens / cost) } : null;
    this.replyCache = { at: now.getTime(), value };
    return value;
  }
}
