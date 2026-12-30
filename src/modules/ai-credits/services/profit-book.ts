import type {
  BilledDay,
  CallDay,
  ChargeDay,
  ChargePhase,
  CostSource,
  DayRow,
  ModelTokenDay,
  ModelUse,
  MonthRow,
  PhaseRow,
  ProfitRow,
  ServiceProfit,
} from "../types/ai-insights.types.js";

const round = (n: number, places = 2) => Number(n.toFixed(places));
const SOURCE_RANK: Record<CostSource, number> = { bill: 3, estimate: 2, price: 1, none: 0 };

/** What one group of calls cost us, in ₹ and $, and where the number came from. */
export interface Costed {
  inr: number;
  usd: number;
  source: CostSource;
}

/**
 * The real cost of AI calls. OpenAI sends one bill a day per model for the whole account (Costs
 * API, synced into ai_provider_cost_daily), not one per call, so each day's bill for a model is
 * shared over that day's calls to it by tokens. Sums of call costs then add up to the bill, day by
 * day, cache writes and all, whatever gian's price table says.
 *
 *   - a model and day on the bill: the call's share of it
 *   - a day after the last synced bill day (today, before the next 6-hourly sync): the period's
 *     real price per token for the model, marked as an estimate
 *   - other providers (Sarvam, Anthropic…, no bill copy): gian's own price
 *   - nothing to go by: 0, marked "none" so the screen says "not priced" rather than free
 */
export class CostShare {
  /** `${date}|${model}` → USD billed */
  private readonly billed = new Map<string, number>();
  /** `${date}|${model}` → tokens logged over every client */
  private readonly tokens = new Map<string, number>();
  /** model → USD per token over the whole period */
  private readonly periodRate = new Map<string, number>();
  private readonly lastBilledDay: string | null;
  readonly billedUsd: number;

  constructor(
    billed: BilledDay[],
    tokens: Pick<ModelTokenDay, "date" | "provider" | "model" | "tokens">[],
    readonly usdInr: number,
  ) {
    const periodUsd = new Map<string, number>();
    const periodTokens = new Map<string, number>();
    let total = 0;
    let last: string | null = null;
    for (const b of billed) {
      const model = CostShare.modelKey(b.model);
      CostShare.add(this.billed, `${b.date}|${model}`, b.usd);
      CostShare.add(periodUsd, model, b.usd);
      total += b.usd;
      if (b.usd > 0 && (!last || b.date > last)) last = b.date;
    }
    for (const t of tokens) {
      if (t.provider !== "openai" || t.tokens <= 0) continue;
      const model = CostShare.modelKey(t.model);
      CostShare.add(this.tokens, `${t.date}|${model}`, t.tokens);
      // only days on the bill count towards the real price per token
      if ((this.billed.get(`${t.date}|${model}`) ?? 0) > 0) CostShare.add(periodTokens, model, t.tokens);
    }
    for (const [model, usd] of periodUsd) {
      const n = periodTokens.get(model) ?? 0;
      if (usd > 0 && n > 0) this.periodRate.set(model, usd / n);
    }
    this.billedUsd = total;
    this.lastBilledDay = last;
  }

  /** gpt-5-mini-2025-08-07 and gpt-5-mini are one model on OpenAI's bill */
  static modelKey(model: string): string {
    return model.trim().toLowerCase().replace(/-\d{4}-\d{2}-\d{2}$/, "");
  }

  private static add(map: Map<string, number>, key: string, n: number) {
    map.set(key, (map.get(key) ?? 0) + n);
  }

  /** OpenAI's bill for one day, every model, in USD */
  billedOn(date: string): number {
    let usd = 0;
    for (const [key, v] of this.billed) if (key.startsWith(`${date}|`)) usd += v;
    return usd;
  }

  /** every day that has a bill */
  billedDays(): string[] {
    return [...new Set([...this.billed.keys()].map((k) => k.slice(0, 10)))].sort();
  }

  cost(c: Pick<CallDay, "date" | "provider" | "model" | "tokens" | "cost" | "costCurrency">): Costed {
    if (c.provider === "openai") {
      const model = CostShare.modelKey(c.model);
      const key = `${c.date}|${model}`;
      const bill = this.billed.get(key) ?? 0;
      if (bill > 0) {
        const all = this.tokens.get(key) ?? 0;
        // a billed day with no logged tokens: the whole bill stays unattributed
        const usd = all > 0 ? (bill * c.tokens) / all : 0;
        return { inr: usd * this.usdInr, usd, source: "bill" };
      }
      const rate = this.periodRate.get(model);
      if (rate && c.tokens > 0 && (!this.lastBilledDay || c.date > this.lastBilledDay)) {
        const usd = rate * c.tokens;
        return { inr: usd * this.usdInr, usd, source: "estimate" };
      }
    }
    if (c.cost > 0 && c.costCurrency === "USD") return { inr: c.cost * this.usdInr, usd: c.cost, source: "price" };
    if (c.cost > 0 && c.costCurrency === "INR") return { inr: c.cost, usd: c.cost / this.usdInr, source: "price" };
    return { inr: 0, usd: 0, source: "none" };
  }

  /** each billed model over the period: bill, tokens, calls and the names gian logged */
  periodModels(calls: Pick<CallDay, "provider" | "model" | "tokens" | "calls">[]) {
    const out = new Map<string, { names: Set<string>; usd: number; tokens: number; calls: number }>();
    const get = (model: string) => {
      const row = out.get(model) ?? { names: new Set<string>(), usd: 0, tokens: 0, calls: 0 };
      out.set(model, row);
      return row;
    };
    for (const [key, usd] of this.billed) get(key.slice(11)).usd += usd;
    for (const c of calls) {
      if (c.provider !== "openai") continue;
      const row = get(CostShare.modelKey(c.model));
      row.names.add(c.model);
      row.tokens += c.tokens;
      row.calls += c.calls;
    }
    return out;
  }
}

/** Running sums for one row of a view. */
class Tally {
  charged = 0;
  cost = 0;
  costUsd = 0;
  uses = 0;
  calls = 0;
  failed = 0;
  tokens = 0;
  inputTokens = 0;
  outputTokens = 0;
  estimated = 0;
  source: CostSource = "none";
  lastAt: Date | null = null;
  readonly clients = new Set<string>();

  call(c: CallDay, costed: Costed) {
    this.cost += costed.inr;
    this.costUsd += costed.usd;
    this.calls += c.calls;
    this.failed += c.failed;
    this.tokens += c.tokens;
    this.inputTokens += c.inputTokens;
    this.outputTokens += c.outputTokens;
    if (costed.source === "estimate") this.estimated += costed.inr;
    if (SOURCE_RANK[costed.source] > SOURCE_RANK[this.source]) this.source = costed.source;
    if (c.lastAt && (!this.lastAt || c.lastAt > this.lastAt)) this.lastAt = c.lastAt;
    if (c.tenantId) this.clients.add(c.tenantId);
  }

  charge(ch: ChargeDay) {
    this.charged += ch.charged;
    this.uses += ch.uses;
    this.clients.add(ch.tenantId);
  }

  /** bill nobody's call explains (no tokens logged that day): a cost with no call */
  unshared(inr: number, usd: number) {
    this.cost += inr;
    this.costUsd += usd;
  }

  row(margin: number): ProfitRow {
    const profit = this.charged - this.cost;
    return {
      charged: round(this.charged),
      cost: round(this.cost),
      costUsd: round(this.costUsd, 4),
      profit: round(profit),
      marginPct: this.charged > 0 ? round((profit / this.charged) * 100, 1) : null,
      atMargin: round(this.cost * margin),
      uses: this.uses,
      calls: this.calls,
      failed: this.failed,
      tokens: this.tokens,
    };
  }
}

/**
 * Adds AI calls (with their real cost) and wallet charges up by day, month, phase, client,
 * feature and model. A phase is "free" before `chargingFrom` (or always, when it isn't set) and
 * "charging" from that UTC day on, so the free trial's cost is never mixed into the profit of
 * paid use.
 *
 * `unshared`: also count OpenAI bill no call explains (on for company-wide views, off for one
 * client, since that money isn't the client's).
 */
export class ProfitBook {
  readonly total = new Tally();
  private readonly days = new Map<string, Tally>();
  private readonly months = new Map<string, Tally>();
  private readonly phases = new Map<ChargePhase, Tally>();
  private readonly phaseDays = new Map<ChargePhase, string[]>();
  readonly clients = new Map<string, { all: Tally; free: Tally; charging: Tally }>();
  private readonly services = new Map<string, Tally>();
  private readonly models = new Map<string, Tally & { key: [string, string, string] }>();
  /** USD of the bill shared out to calls, per day */
  private readonly shared = new Map<string, number>();

  constructor(
    private readonly share: CostShare,
    private readonly chargingFrom: string | null,
    private readonly margin: number,
    /** every UTC day of the period, oldest first */
    private readonly window: string[],
  ) {
    for (const date of window) {
      this.days.set(date, new Tally());
      const phase = this.phaseOf(date);
      this.phaseDays.set(phase, [...(this.phaseDays.get(phase) ?? []), date]);
    }
  }

  phaseOf(date: string): ChargePhase {
    return this.chargingFrom && date >= this.chargingFrom ? "charging" : "free";
  }

  private static get<K, V>(map: Map<K, V>, key: K, make: () => V): V {
    const hit = map.get(key);
    if (hit) return hit;
    const made = make();
    map.set(key, made);
    return made;
  }

  /** the tallies a day's numbers go into */
  private targets(date: string, tenantId: string | null, service: string) {
    const phase = this.phaseOf(date);
    const out = [
      this.total,
      ProfitBook.get(this.days, date, () => new Tally()),
      ProfitBook.get(this.months, date.slice(0, 7), () => new Tally()),
      ProfitBook.get(this.phases, phase, () => new Tally()),
      ProfitBook.get(this.services, service, () => new Tally()),
    ];
    if (tenantId) {
      const c = ProfitBook.get(this.clients, tenantId, () => ({ all: new Tally(), free: new Tally(), charging: new Tally() }));
      out.push(c.all, c[phase]);
    }
    return out;
  }

  call(c: CallDay): Costed {
    const costed = this.share.cost(c);
    if (costed.source === "bill") this.shared.set(c.date, (this.shared.get(c.date) ?? 0) + costed.usd);
    for (const t of this.targets(c.date, c.tenantId, c.service)) t.call(c, costed);
    const key = `${c.service}|${c.provider}|${c.model}`;
    const m = ProfitBook.get(this.models, key, () =>
      Object.assign(new Tally(), { key: [c.service, c.provider, c.model] as [string, string, string] }),
    );
    m.call(c, costed);
    return costed;
  }

  charge(ch: ChargeDay) {
    for (const t of this.targets(ch.date, ch.tenantId, ch.service)) t.charge(ch);
  }

  /** count each day's bill no call took (call once, after every call is in) */
  addUnshared() {
    for (const date of this.share.billedDays()) {
      if (!this.days.has(date)) continue;
      const usd = Math.max(0, this.share.billedOn(date) - (this.shared.get(date) ?? 0));
      if (usd < 1e-9) continue;
      const inr = usd * this.share.usdInr;
      for (const t of [
        this.total,
        this.days.get(date)!,
        ProfitBook.get(this.months, date.slice(0, 7), () => new Tally()),
        ProfitBook.get(this.phases, this.phaseOf(date), () => new Tally()),
      ])
        t.unshared(inr, usd);
    }
  }

  row(t: Tally): ProfitRow {
    return t.row(this.margin);
  }

  phase(phase: ChargePhase): PhaseRow | null {
    const days = this.phaseDays.get(phase);
    if (!days?.length) return null;
    const t = this.phases.get(phase) ?? new Tally();
    return { phase, from: days[0]!, to: days.at(-1)!, clients: t.clients.size, ...this.row(t) };
  }

  daily(): DayRow[] {
    return this.window.map((date) => {
      const t = this.days.get(date)!;
      return {
        date,
        phase: this.phaseOf(date),
        cost: round(t.cost),
        costUsd: round(t.costUsd, 4),
        charged: round(t.charged),
        calls: t.calls,
      };
    });
  }

  monthly(): MonthRow[] {
    const months = [...new Set(this.window.map((d) => d.slice(0, 7)))];
    return months.map((month) => {
      const t = this.months.get(month) ?? new Tally();
      const phases = new Set(this.window.filter((d) => d.startsWith(month)).map((d) => this.phaseOf(d)));
      const r = this.row(t);
      return {
        month,
        phase: phases.size > 1 ? "mixed" : [...phases][0]!,
        cost: r.cost,
        costUsd: r.costUsd,
        charged: r.charged,
        profit: r.profit,
        atMargin: r.atMargin,
        uses: r.uses,
        calls: r.calls,
        clients: t.clients.size,
      };
    });
  }

  serviceRows(): ServiceProfit[] {
    return [...this.services.entries()]
      .map(([service, t]) => ({ service, clients: t.clients.size, ...this.row(t) }))
      .sort((a, b) => b.cost - a.cost || b.charged - a.charged);
  }

  modelRows(): ModelUse[] {
    return [...this.models.values()]
      .map((m) => ({
        service: m.key[0],
        provider: m.key[1],
        model: m.key[2],
        calls: m.calls,
        failed: m.failed,
        inputTokens: m.inputTokens,
        outputTokens: m.outputTokens,
        cost: round(m.cost),
        costUsd: round(m.costUsd, 4),
        source: m.source,
        estimated: m.estimated > 0,
        lastAt: m.lastAt,
      }))
      .sort((a, b) => b.cost - a.cost || b.calls - a.calls);
  }

  /** ₹ of estimated cost in the whole book */
  get estimated(): number {
    return round(this.total.estimated);
  }

  /** ₹ of cost from gian's own prices (providers with no bill copy) */
  get priced(): number {
    let inr = 0;
    for (const m of this.models.values()) if (m.source === "price") inr += m.cost;
    return round(inr);
  }
}

export { Tally };
