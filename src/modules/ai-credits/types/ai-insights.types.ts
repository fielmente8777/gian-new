// Profit and adoption of AI across every client, for the admin console's AI credits screens.
// Read only: gian's usage collections, gian-new's OpenAI bill copy, and the payments list.

/** AI calls one client made with one feature and model on one UTC day (gian's aiprovidercalls). */
export interface CallDay {
  /** YYYY-MM-DD, UTC */
  date: string;
  tenantId: string | null;
  service: string;
  provider: string;
  model: string;
  calls: number;
  failed: number;
  /** tokens of the successful calls (input + output) */
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  /** cost gian worked out from its own price table, in `costCurrency` (0 when unpriced) */
  cost: number;
  costCurrency: string;
  lastAt: Date | null;
}

/** Tokens per UTC day and model over every client: what each day's OpenAI bill is shared over. */
export interface ModelTokenDay {
  date: string;
  provider: string;
  model: string;
  tokens: number;
}

/** What a client's wallet was charged for one feature on one UTC day (aiusagelogs, history rows left out). */
export interface ChargeDay {
  date: string;
  tenantId: string;
  service: string;
  uses: number;
  failed: number;
  charged: number;
}

/** OpenAI's bill (Costs API copy) for one model on one UTC day, in USD. */
export interface BilledDay {
  date: string;
  model: string;
  usd: number;
}

/** AI credit recharges paid in the period, per client and package (payments kind ai_credits). */
export interface PaidRecharge {
  ndid: string;
  packageName: string;
  count: number;
  /** before GST: what we keep */
  taxablePaise: number;
  totalPaise: number;
  credits: number;
}

/** Calls per UTC day and how many clients made them. */
export interface ActiveDay {
  date: string;
  clients: number;
  calls: number;
}

export interface AiInsightsStore {
  /** `tenantId`: one client only */
  callDays(from: Date, to: Date, tenantId?: string): Promise<CallDay[]>;
  modelTokenDays(from: Date, to: Date): Promise<ModelTokenDay[]>;
  chargeDays(from: Date, to: Date, tenantId?: string): Promise<ChargeDay[]>;
  /** fromDay/toDay: YYYY-MM-DD, inclusive */
  billedDays(fromDay: string, toDay: string): Promise<BilledDay[]>;
  paid(from: Date, to: Date, ndid?: string): Promise<PaidRecharge[]>;
  /** credits staff gave for free (positive adjustments), per client */
  freeCredits(from: Date, to: Date): Promise<Map<string, number>>;
  activeDays(from: Date, to: Date): Promise<ActiveDay[]>;
  /** the first AI call ever of each client that made one */
  firstCalls(tenantIds: string[]): Promise<Map<string, Date>>;
}

/**
 * Where a cost came from:
 *   bill      the call's share of OpenAI's bill for that day and model (by tokens)
 *   estimate  OpenAI's bill for the day isn't synced yet (every 6 hours): the period's real price per token
 *   price     gian's own price table (providers with no bill copy: Sarvam, Anthropic…)
 *   none      no bill and no price: shown as unpriced, never as free
 */
export type CostSource = "bill" | "estimate" | "price" | "none";

/** free: before the day charging started (or no start day set); charging: from that day on */
export type ChargePhase = "free" | "charging";

/** Money in ₹ for one row of the profit view. profit = charged − cost. */
export interface ProfitRow {
  /** what hotels' wallets were charged (₹, 1 credit = ₹1) */
  charged: number;
  /** what the AI cost us (₹): OpenAI's real bill shared out by tokens, other providers at gian's price */
  cost: number;
  /** the same cost in US dollars, at the rate used */
  costUsd: number;
  profit: number;
  /** profit ÷ charged in %, null when nothing was charged */
  marginPct: number | null;
  /** what the use is worth at the console's margin (cost × margin): what cost + margin would charge */
  atMargin: number;
  uses: number;
  calls: number;
  failed: number;
  tokens: number;
}

/** One phase (free trial or charging) of the period. */
export interface PhaseRow extends ProfitRow {
  phase: ChargePhase;
  /** the first and last UTC day of the period in this phase */
  from: string;
  to: string;
  clients: number;
}

export interface ClientProfit extends ProfitRow {
  ndid: string;
  hotelName: string | null;
  /** recharges paid in the period, before GST (₹) */
  paid: number;
  /** credits staff gave for free in the period */
  freeCredits: number;
  /** AI cost while AI was free for hotels */
  freeCost: number;
  /** charged − cost while charging; null when no day of the period was charging */
  chargingProfit: number | null;
}

export interface ServiceProfit extends ProfitRow {
  service: string;
  clients: number;
}

/** One feature, provider and model, with what it really cost. */
export interface ModelUse {
  service: string;
  provider: string;
  model: string;
  calls: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  costUsd: number;
  /** bill wins over estimate over price; a row mixing days is labelled by its best source */
  source: CostSource;
  /** part of the cost is an estimate (today's calls, before OpenAI's bill syncs) */
  estimated: boolean;
  lastAt: Date | null;
}

export interface MonthRow {
  /** YYYY-MM */
  month: string;
  /** mixed: the month the charging started in */
  phase: ChargePhase | "mixed";
  cost: number;
  costUsd: number;
  charged: number;
  profit: number;
  atMargin: number;
  uses: number;
  calls: number;
  clients: number;
}

export interface DayRow {
  date: string;
  phase: ChargePhase;
  cost: number;
  costUsd: number;
  charged: number;
  calls: number;
}

/** The ₹ per $ and charging settings every view is worked out with. */
export interface InsightRates {
  /** ₹ per $ used; `rateAssumed` = not set in the console, so a typical rate was used */
  usdInrRate: number;
  rateAssumed: boolean;
  rateUpdatedAt: Date | null;
  pricingMode: "flat" | "cost_plus";
  marginMultiplier: number;
  /** the UTC day hotels started paying for AI (YYYY-MM-DD); null = AI is still free */
  chargingFrom: string | null;
}

export interface ProfitView extends InsightRates {
  days: number;
  from: Date;
  to: Date;
  totals: ProfitRow & {
    /** recharges paid, before GST (₹): the cash we keep */
    paid: number;
    gstCollected: number;
    recharges: number;
    freeCredits: number;
    /** OpenAI's whole bill for the period, in ₹ and $ (calls no client is linked to included) */
    billed: number;
    billedUsd: number;
    /** AI cost from providers with no bill copy (gian's price), ₹ */
    otherProviders: number;
    /** cost of calls whose day isn't on OpenAI's bill yet, ₹ */
    estimated: number;
    /** part of the cost not linked to any client (tests, background jobs, bill days with no logged call) */
    unattributed: number;
    clients: number;
  };
  phases: { free: PhaseRow | null; charging: PhaseRow | null };
  clients: ClientProfit[];
  services: ServiceProfit[];
  packages: { packageName: string; count: number; paid: number; credits: number }[];
  daily: DayRow[];
  monthly: MonthRow[];
}

/** One client's AI use, cost and charges, for the console's client panel. */
export interface ClientInsight extends InsightRates {
  ndid: string;
  hotelName: string | null;
  days: number;
  from: Date;
  to: Date;
  totals: ProfitRow & {
    inputTokens: number;
    outputTokens: number;
    paid: number;
    freeCredits: number;
    recharges: number;
    estimated: number;
  };
  phases: { free: PhaseRow | null; charging: PhaseRow | null };
  services: ServiceProfit[];
  models: ModelUse[];
  daily: DayRow[];
  monthly: MonthRow[];
  firstAt: Date | null;
  lastAt: Date | null;
}

/** Each feature, provider and model of a period with its real cost, for the Usage screen. */
export interface FeatureCosts extends InsightRates {
  models: ModelUse[];
}

/** What OpenAI really charged per model, next to what gian charges with. */
export interface ModelRate {
  model: string;
  /** the model names gian logged (and prices by), e.g. gpt-5-mini and gpt-5-mini-2025-08-07 */
  names: string[];
  billedUsd: number;
  tokens: number;
  calls: number;
  /** OpenAI's bill ÷ tokens, in USD per 1M tokens: the price to put in Pricing */
  usdPer1M: number | null;
}

export interface FeatureAdoption {
  service: string;
  clients: number;
  calls: number;
  failed: number;
  cost: number;
  costUsd: number;
  charged: number;
  lastAt: Date | null;
}

export interface ClientAdoption {
  ndid: string;
  hotelName: string | null;
  services: string[];
  calls: number;
  failed: number;
  tokens: number;
  cost: number;
  costUsd: number;
  charged: number;
  /** cost × margin: what this use would have been charged at the console's margin */
  atMargin: number;
  firstAt: Date | null;
  lastAt: Date | null;
}

export interface AdoptionView extends InsightRates {
  days: number;
  from: Date;
  to: Date;
  totals: {
    /** every client (not in the trash) */
    clients: number;
    /** clients that made an AI call in the period */
    usingAi: number;
    /** usingAi ÷ clients in % */
    adoptionPct: number | null;
    /** made an AI call in the last 7 days */
    active7: number;
    /** whose first AI call ever was in the period */
    newInPeriod: number;
    /** paid at least one recharge in the period */
    paying: number;
    calls: number;
    failed: number;
    /** what the clients' AI use cost us (₹, $) and what their wallets were charged */
    cost: number;
    costUsd: number;
    charged: number;
  };
  features: FeatureAdoption[];
  clients: ClientAdoption[];
  daily: ActiveDay[];
}
