/** A time window, already turned into instants by the service (business days, India time). */
export interface Window {
  start: Date;
  end: Date;
}

/** One property of one account: every analytics query is scoped to it. */
export interface PropertyScope {
  ndid: string;
  hid: string;
}

// ── leads (ContactUs) ────────────────────────────────────────────────────────

export interface CountBy {
  /** source (`created_from`) or stage (lower-cased `status`); null when the lead has none */
  key: string | null;
  count: number;
}

export interface LeadCounts {
  total: number;
  converted: number;
  bySource: CountBy[];
  byStage: CountBy[];
}

export interface LeadStats extends LeadCounts {
  /** leads that came in today (business day) */
  today: number;
  /** WhatsApp conversations of the property, all time */
  whatsappConversations: number;
  /** the window counted, or null for all time */
  window: { from: string; to: string } | null;
}

/** Read access to the lead counts (gian's ContactUs, whatsapp-conversations). */
export interface LeadStatsStore {
  /** Counts in the window (all time when null). Held leads (`heldAt`) are never counted. */
  counts(scope: PropertyScope, window: Window | null, convertedStages: readonly string[]): Promise<LeadCounts>;
  countCreatedIn(scope: PropertyScope, window: Window): Promise<number>;
  whatsappConversations(scope: PropertyScope): Promise<number>;
}

// ── calls (Exotel, gian's `calls`) ───────────────────────────────────────────

export interface CallTotals {
  totalCalls: number;
  successfulCalls: number;
  missedCalls: number;
  followUps: number;
  totalTalkTime: number;
  averageDuration: number;
}

export interface CallDay {
  /** business day "YYYY-MM-DD" */
  date: string;
  totalCalls: number;
  successfulCalls: number;
  missedCalls: number;
}

export interface CallCaller {
  phoneNumber: string | null;
  totalCalls: number;
  totalTalkTime: number;
  averageDuration: number;
  lastCall: Date | null;
}

/** Read access to the call counts. */
export interface CallStatsStore {
  totals(scope: PropertyScope, window: Window): Promise<CallTotals>;
  byDay(scope: PropertyScope, window: Window): Promise<CallDay[]>;
  /** counts grouped by one field: status, direction or stage */
  countBy(scope: PropertyScope, window: Window, field: "status" | "direction" | "stage"): Promise<CountBy[]>;
  topCallers(scope: PropertyScope, window: Window, limit: number): Promise<CallCaller[]>;
}

/** A number this window, the same-length window just before, and the change. */
export interface Metric {
  value: number;
  previous: number;
  /** percent change; 100 when it went from 0 to something */
  change: number;
  trend: "up" | "down" | "neutral";
}

export interface CallAnalytics {
  window: { from: string; to: string };
  summary: {
    totalCalls: Metric;
    successfulCalls: Metric;
    missedCalls: Metric;
    followUps: Metric;
    totalTalkTime: Metric;
    averageDuration: Metric;
    /** percent of calls answered (talk time > 0) */
    successRate: number;
    missedRate: number;
  };
  trend: CallDay[];
  byStatus: CountBy[];
  byDirection: CountBy[];
  byStage: CountBy[];
  topCallers: CallCaller[];
}
