// Types of the ai-credits module. The "Store" interfaces are ports: the repositories implement
// them over MongoDB and the tests replace them with in-memory fakes.

/** Who did something from the admin console. gian's audit rows name the actor by email. */
export interface Actor {
  email: string;
  ip: string | null;
}

// ── wallets and the ledger (gian's aiwallets / aicredittransactions / aiusagelogs) ─────────

export type WalletStatus = "active" | "suspended";

/** One client's AI wallet. A client without a wallet yet reads as an empty, active one. */
export interface WalletView {
  ndid: string;
  /** false until gian or staff create the wallet */
  exists: boolean;
  balance: number;
  /** part of the balance held by AI requests running right now */
  reservedCredits: number;
  /** balance - reserved: what the next request can use */
  available: number;
  totalPurchased: number;
  totalUsed: number;
  totalAdjustedIn: number;
  totalAdjustedOut: number;
  status: WalletStatus;
  lastRechargeAt: Date | null;
}

export type LedgerType = "purchase" | "usage" | "adjustment";

/** One real balance change, as gian writes it. */
export interface LedgerEntry {
  id: string;
  type: LedgerType;
  /** signed: + added credits, - removed them */
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  service: string | null;
  description: string;
  referenceId: string;
  performedBy: string | null;
  createdAt: Date;
}

export interface LedgerPage {
  items: LedgerEntry[];
  /** pass as `before` for older entries; null when there are none */
  nextCursor: string | null;
}

export interface UsageRow {
  key: string;
  credits: number;
  tokens: number;
  costUsd: number;
  operations: number;
}

/** What a client's AI used since `from`, from gian's aiusagelogs. */
export interface UsageSummary {
  from: Date;
  credits: number;
  /** owed but not taken because the balance ran out mid-request */
  uncollectedCredits: number;
  tokens: number;
  costUsd: number;
  operations: number;
  byService: UsageRow[];
  byModel: UsageRow[];
}

export interface Adjustment {
  ndid: string;
  direction: "add" | "deduct";
  /** whole credits, > 0 */
  amount: number;
  reason: string;
  /** the same key twice applies the change once */
  idempotencyKey: string;
}

export interface AdjustmentResult {
  transactionId: string;
  balanceBefore: number;
  balanceAfter: number;
  /** true when this key was already applied: nothing changed this time */
  replayed: boolean;
}

/** Credits a hotel paid for (a recharge package), added once per payment order. */
export interface Purchase {
  ndid: string;
  /** whole credits, > 0 */
  credits: number;
  /** the payment order: the same order twice adds the credits once */
  orderId: string;
  paymentId: string;
  /** what the ledger row says, e.g. "Growth package recharge" */
  description: string;
  /** what was paid, in paise, GST included */
  amountPaise: number;
  currency: string;
}

export interface WalletTotals {
  wallets: number;
  suspended: number;
  balance: number;
  reserved: number;
  available: number;
  totalPurchased: number;
  totalUsed: number;
}

export interface WalletStore {
  find(ndid: string): Promise<WalletView>;
  findMany(ndids: string[]): Promise<Map<string, WalletView>>;
  totals(): Promise<WalletTotals>;
  /** wallets with the least available credits first, only those below `below` */
  lowest(limit: number, below: number): Promise<WalletView[]>;
  ledger(ndid: string, page: { limit: number; before?: string }): Promise<LedgerPage>;
  usage(ndid: string, from: Date): Promise<UsageSummary>;
  /**
   * Adds or removes credits in one transaction: wallet, ledger row and gian's audit row.
   * A deduction never takes more than the available credits (InsufficientCreditsError).
   */
  adjust(adjustment: Adjustment, actor: Actor): Promise<AdjustmentResult>;
  /**
   * Adds paid credits in one transaction: wallet (balance, totalPurchased, lastRechargeAt) and a
   * `purchase` ledger row keyed `purchase:<orderId>`, the key gian's own recharge uses, so an
   * order is credited once whichever backend gets to it first.
   */
  purchase(purchase: Purchase): Promise<AdjustmentResult>;
  setStatus(ndid: string, status: WalletStatus, reason: string, actor: Actor): Promise<{ before: WalletStatus }>;
}

// ── pricing, packages and settings (gian's aipricings / aicreditpackages / aicreditsettings) ──

export type RowStatus = "active" | "inactive";

/** Provider prices per 1M tokens in `currency`; creditConversionRate = credits per 1 unit of cost. */
export interface PricingRow {
  id: string;
  provider: string;
  model: string;
  inputPrice: number;
  outputPrice: number;
  embeddingPrice: number;
  requestPrice: number;
  currency: string;
  creditConversionRate: number;
  status: RowStatus;
  updatedAt: Date | null;
  updatedBy: string | null;
}
export type PricingInput = Omit<PricingRow, "id" | "updatedAt" | "updatedBy">;

/** A recharge pack the hotel dashboard sells. Price in major units of `currency` (₹). */
export interface CreditPackage {
  id: string;
  name: string;
  credits: number;
  price: number;
  currency: string;
  status: RowStatus;
  popular: boolean;
  sortOrder: number;
  updatedAt: Date | null;
}
export type PackageInput = Omit<CreditPackage, "id" | "updatedAt">;

/** gian's single aicreditsettings document (key "global"). */
export interface CreditSettings {
  /** Charging on/off. Off: gian runs AI for every hotel with no holds, charges or 402s. */
  enabled: boolean;
  lowThreshold: number;
  criticalThreshold: number;
  chatReserveCredits: number;
  reserveMultiplier: number;
  reservationTtlMinutes: number;
  fallbackCreditsPer1kTokens: number;
  fallbackCreditsPerRequest: number;
  /**
   * Price per use, by service (1 credit = Rs 1): whatsapp_ai 0.5 = Rs 0.50 per reply whatever
   * its length. Always above 0. A service not listed costs gian's default price.
   */
  servicePrices: Record<string, number>;
  /**
   * Display only: the tokens one ₹ of wallet balance is shown as on the recharge packages
   * (₹499 ≈ 49.9M tokens). The wallet and every charge stay in ₹.
   */
  tokensPerRupee: number;
  /**
   * How hotels are charged. flat: servicePrices per use. cost_plus: every use at what the
   * provider charged us, in ₹, × marginMultiplier (owner 2026-12-29: we pay ₹100, the hotel ₹150).
   */
  pricingMode: PricingMode;
  /** ₹ the hotel pays per ₹ of provider cost; 1.5 = 50% on top. Never below 1. */
  marginMultiplier: number;
  /** ₹ per US dollar for charging in cost_plus mode; null = not set (USD prices can't be converted) */
  usdInrRate: number | null;
}

export type PricingMode = "flat" | "cost_plus";

export interface Changed<T> {
  before: T;
  after: T;
}

export interface CreditCatalogueStore {
  listPricing(): Promise<PricingRow[]>;
  /** DuplicatePricingError when the provider + model already has a row */
  createPricing(input: PricingInput, actor: Actor): Promise<PricingRow>;
  updatePricing(id: string, changes: Partial<PricingInput>, actor: Actor): Promise<Changed<PricingRow> | null>;
  listPackages(): Promise<CreditPackage[]>;
  createPackage(input: PackageInput, actor: Actor): Promise<CreditPackage>;
  updatePackage(id: string, changes: Partial<PackageInput>, actor: Actor): Promise<Changed<CreditPackage> | null>;
  getSettings(): Promise<CreditSettings>;
  updateSettings(changes: Partial<CreditSettings>, actor: Actor): Promise<Changed<CreditSettings>>;
}

/** One row of gian's aiadminauditlogs (written by gian's dashboard admin page and by us). */
export interface GianAuditEntry {
  id: string;
  actor: string;
  action: string;
  tenantId: string | null;
  target: string | null;
  before: unknown;
  after: unknown;
  reason: string | null;
  ip: string | null;
  createdAt: Date;
}

export interface GianAuditStore {
  list(query: { limit: number; before?: string; tenantId?: string }): Promise<{
    items: GianAuditEntry[];
    nextCursor: string | null;
  }>;
}

// ── the OpenAI account (gian-new's own collections) ────────────────────────────────────────

/** One day's OpenAI cost for one line item and project, from the Costs API. Dates are UTC. */
export interface DailyCost {
  /** YYYY-MM-DD (UTC) */
  date: string;
  lineItem: string;
  projectId: string | null;
  amountUsd: number;
}

export interface ProviderCostStore {
  /** the newest day saved, or null before the first sync */
  latestDate(): Promise<string | null>;
  /** Replaces everything saved for these days with `rows` (OpenAI revises recent days). */
  replaceDays(days: string[], rows: DailyCost[], fetchedAt: Date): Promise<void>;
  /** total per day, both ends included */
  dailyTotals(from: string, to: string): Promise<{ date: string; amountUsd: number }[]>;
  lineItems(from: string, to: string): Promise<{ lineItem: string; amountUsd: number }[]>;
  sumSince(from: string): Promise<number>;
  /** every saved row (day, line item, project), both ends included */
  costRows(from: string, to: string): Promise<DailyCost[]>;
}

/** OpenAI's organization usage, projects and API keys (integrations/openai, admin key). */
export interface OpenAiUsageApi {
  usage(
    startTime: number,
    endTime: number,
  ): Promise<
    {
      startTime: number;
      model: string | null;
      apiKeyId: string | null;
      projectId: string | null;
      requests: number;
      inputTokens: number;
      outputTokens: number;
      cachedTokens: number;
    }[]
  >;
  projects(): Promise<{ id: string; name: string; status: string }[]>;
  apiKeys(projectId: string): Promise<
    {
      id: string;
      name: string;
      redactedValue: string;
      projectId: string;
      createdAt: Date;
      lastUsedAt: Date | null;
      owner: string | null;
    }[]
  >;
}

/** What gian itself recorded for OpenAI calls, per UTC day, to compare with OpenAI's bill. */
export interface TrackedCostDay {
  date: string;
  /** every OpenAI call gian made (aiprovidercalls), billed to a client or not */
  trackedUsd: number;
  /** the part billed to a client wallet (aiusagelogs) */
  billedUsd: number;
  calls: number;
}

/** Failed AI calls of one kind (provider, feature, HTTP status, error), as gian recorded them. */
export interface ProviderFailure {
  provider: string;
  service: string;
  model: string;
  httpStatus: number | null;
  errorType: string | null;
  count: number;
  firstAt: Date;
  lastAt: Date;
}

/** Calls per Eazotel feature and provider/model (aiprovidercalls), for the usage screen. */
export interface ServiceUsage {
  service: string;
  provider: string;
  model: string;
  calls: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  /** USD where gian could price the call */
  costUsd: number;
  lastAt: Date;
}

export interface TrackedCostStore {
  daily(from: Date, to: Date): Promise<TrackedCostDay[]>;
  /** failed calls since `since`, grouped, most frequent first */
  failures(since: Date): Promise<ProviderFailure[]>;
  /** calls since `since` by feature, provider and model, busiest first */
  byService(since: Date): Promise<ServiceUsage[]>;
  /** true when OpenAI answered at least one call after `since` */
  answeredSince(since: Date): Promise<boolean>;
}

/** Money put into the OpenAI account, recorded by hand (OpenAI has no balance API). */
export interface TopUp {
  id: string;
  /**
   * topup: money paid into OpenAI. balance: the balance OpenAI's billing page showed that day;
   * the latest balance restarts the count (later top-ups are added, spend after that day taken off).
   */
  kind: "topup" | "balance";
  amountUsd: number;
  /** YYYY-MM-DD the money reached OpenAI */
  paidOn: string;
  note: string | null;
  createdBy: string;
  createdAt: Date;
  updatedBy: string | null;
  updatedAt: Date | null;
}
export type TopUpInput = Pick<TopUp, "amountUsd" | "paidOn" | "note"> & { kind?: TopUp["kind"] };

export interface TopUpStore {
  list(): Promise<TopUp[]>;
  create(input: TopUpInput, by: string, now: Date): Promise<TopUp>;
  update(id: string, changes: Partial<TopUpInput>, by: string, now: Date): Promise<Changed<TopUp> | null>;
}

/** Pool alerts and display settings, set from the console. */
export interface PoolSettings {
  /** alert when the OpenAI pool falls below this many USD */
  lowPoolUsd: number;
  /** alert when the pool lasts fewer days than this at the last 7 days' spend */
  lowRunwayDays: number;
  /** besides every active super admin and Eazotel support (always emailed) */
  alertEmails: string[];
  /** WhatsApp numbers (country code first) told by Eazotel's own number; [] = no WhatsApp alert */
  alertWhatsappNumbers: string[];
  /**
   * the approved WhatsApp template for the alert: openai_balance_low, whose body takes 2 values:
   * what happened, what to do (ai_credits_low is the hotels' own wallet alert, not this one)
   */
  alertWhatsappTemplate: { name: string; language: string };
  /** how many times one problem is told (once a day) before we stop, until OpenAI has credit again */
  alertMaxReminders: number;
  /** for showing ₹ next to USD; null = not set, nothing converted */
  usdInrRate: number | null;
  usdInrRateUpdatedAt: Date | null;
  /**
   * the UTC day (YYYY-MM-DD) hotels started paying for AI. The profit screens count AI cost before
   * it as the free trial, apart from the profit of paid use. null = AI is still free.
   */
  chargingFrom: string | null;
  updatedBy: string | null;
}
export type PoolSettingsInput = Partial<
  Pick<
    PoolSettings,
    | "lowPoolUsd"
    | "lowRunwayDays"
    | "alertEmails"
    | "usdInrRate"
    | "alertWhatsappNumbers"
    | "alertWhatsappTemplate"
    | "alertMaxReminders"
    | "chargingFrom"
  >
>;

export const DEFAULT_POOL_SETTINGS: PoolSettings = {
  lowPoolUsd: 25,
  lowRunwayDays: 5,
  alertEmails: [],
  alertWhatsappNumbers: [],
  alertWhatsappTemplate: { name: "openai_balance_low", language: "en" },
  alertMaxReminders: 3,
  usdInrRate: null,
  usdInrRateUpdatedAt: null,
  chargingFrom: null,
  updatedBy: null,
};

/** out_of_credit: OpenAI refused calls for want of credit (credit_balance_exhausted / insufficient_quota) */
export type PoolAlertKind = "low_pool" | "low_runway" | "out_of_credit";

export interface SyncStatus {
  at: Date;
  ok: boolean;
  /** days fetched, oldest first */
  from: string | null;
  to: string | null;
  rows: number;
  error: string | null;
}

/** Where a guest chats with the AI. */
export type ChatApp = "whatsapp" | "instagram" | "messenger" | "website_chatbot";

export interface ChatUsageQuery {
  from: Date;
  app?: ChatApp;
  /** part of the guest's name or number */
  search?: string;
  sort: "credits" | "replies" | "recent";
  page: number;
  limit: number;
}

/** The lead (ContactUs) a chat belongs to. */
export interface ChatLead {
  id: string;
  hid: string;
  name: string | null;
  stage: string | null;
  source: string | null;
}

export interface ChatUsageRow {
  chatId: string;
  app: ChatApp;
  /** the guest as saved with the AI use */
  name: string | null;
  contact: string | null;
  /** AI replies that were sent; failed ones are never charged */
  replies: number;
  failed: number;
  /** credits charged (₹1 each) */
  credits: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** what the AI provider charged us */
  costUsd: number;
  lastUsedAt: Date;
  lead: ChatLead | null;
}

export interface ChatUsagePage {
  items: ChatUsageRow[];
  page: number;
  limit: number;
  total: number;
  /** every chat of the period and app, whatever the search */
  totals: Pick<ChatUsageRow, "replies" | "failed" | "credits" | "totalTokens" | "costUsd"> & { chats: number };
  /** replies from before the chat was saved with each use */
  unlinked: { replies: number; credits: number };
}

export interface ChatUsageStore {
  list(ndid: string, query: ChatUsageQuery): Promise<ChatUsagePage>;
}

/** When an alert last went out, and how many times for the same problem. */
export interface SentAlert {
  at: Date;
  count: number;
}

export interface PoolStateStore {
  getSettings(): Promise<PoolSettings>;
  saveSettings(input: PoolSettingsInput, by: string, now: Date): Promise<Changed<PoolSettings>>;
  lastAlert(kind: PoolAlertKind): Promise<SentAlert | null>;
  markAlert(kind: PoolAlertKind, sent: SentAlert): Promise<void>;
  lastSync(): Promise<SyncStatus | null>;
  saveSync(status: SyncStatus): Promise<void>;
  /** True when this caller now holds the lock until `until`. A held, unexpired lock answers false. */
  acquireLock(name: string, owner: string, until: Date, now: Date): Promise<boolean>;
  releaseLock(name: string, owner: string): Promise<void>;
}

/** Reads OpenAI's organization costs (integrations/openai). */
export interface OpenAiCosts {
  costs(
    startTime: number,
    endTime: number,
  ): Promise<{ startTime: number; endTime: number; lineItem: string; projectId: string | null; amountUsd: number }[]>;
}

/** Active super admins' emails, from the admin module (the alert recipients). */
export type AlertRecipients = () => Promise<string[]>;
