import { ForbiddenError } from "../../../shared/errors/http-errors.js";
import { BusinessDay } from "../../../shared/utils/business-day.js";
import type { AuthContext } from "../../auth/index.js";
import type {
  CallAnalytics,
  CallStatsStore,
  LeadStats,
  LeadStatsStore,
  Metric,
  PropertyScope,
  Window,
} from "../types/analytics.types.js";

/** Lead stages that count as converted (gian's rule; "resereved" is an old typo kept in data). */
export const CONVERTED_STAGES = ["converted", "reserved", "resereved"] as const;

export type RangePreset = "today" | "7days" | "15days" | "30days";

/** What a caller asks for: a preset, or from/to (each "YYYY-MM-DD" or a full ISO time). */
export interface WindowQuery {
  range?: RangePreset;
  from?: string;
  to?: string;
}

const PRESET_DAYS: Record<RangePreset, number> = { today: 1, "7days": 7, "15days": 15, "30days": 30 };
const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const TOP_CALLERS = 10;
const DEFAULT_CALL_DAYS = 30;

/**
 * The numbers behind the dashboard's home page and Calls analytics. Every query is scoped to
 * the signed-in account (ndid from the token) and one property it may open.
 */
export class AnalyticsService {
  constructor(
    private readonly leads: LeadStatsStore,
    private readonly calls: CallStatsStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Lead totals, sources, stages, converted, today's leads and WhatsApp conversations. */
  async leadStats(ctx: AuthContext, hid: string, query: WindowQuery): Promise<LeadStats> {
    const scope = AnalyticsService.scope(ctx, hid);
    const window = this.window(query);
    const [counts, today, whatsappConversations] = await Promise.all([
      this.leads.counts(scope, window, CONVERTED_STAGES),
      this.leads.countCreatedIn(scope, BusinessDay.today(this.now())),
      this.leads.whatsappConversations(scope),
    ]);
    return { ...counts, today, whatsappConversations, window: window ? AnalyticsService.label(window) : null };
  }

  /** Calls in the window (default: the last 30 days) against the same-length window before. */
  async callAnalytics(ctx: AuthContext, hid: string, query: WindowQuery): Promise<CallAnalytics> {
    const scope = AnalyticsService.scope(ctx, hid);
    const window = this.window(query) ?? BusinessDay.lastDays(DEFAULT_CALL_DAYS, this.now());
    const length = window.end.getTime() - window.start.getTime();
    const before: Window = { start: new Date(window.start.getTime() - length - 1), end: new Date(window.start.getTime() - 1) };

    const [current, previous, trend, byStatus, byDirection, byStage, topCallers] = await Promise.all([
      this.calls.totals(scope, window),
      this.calls.totals(scope, before),
      this.calls.byDay(scope, window),
      this.calls.countBy(scope, window, "status"),
      this.calls.countBy(scope, window, "direction"),
      this.calls.countBy(scope, window, "stage"),
      this.calls.topCallers(scope, window, TOP_CALLERS),
    ]);
    const rate = (part: number) => (current.totalCalls > 0 ? Math.round((part / current.totalCalls) * 10_000) / 100 : 0);
    return {
      window: AnalyticsService.label(window),
      summary: {
        totalCalls: AnalyticsService.metric(current.totalCalls, previous.totalCalls),
        successfulCalls: AnalyticsService.metric(current.successfulCalls, previous.successfulCalls),
        missedCalls: AnalyticsService.metric(current.missedCalls, previous.missedCalls),
        followUps: AnalyticsService.metric(current.followUps, previous.followUps),
        totalTalkTime: AnalyticsService.metric(current.totalTalkTime, previous.totalTalkTime),
        averageDuration: AnalyticsService.metric(current.averageDuration, previous.averageDuration),
        successRate: rate(current.successfulCalls),
        missedRate: rate(current.missedCalls),
      },
      trend,
      byStatus,
      byDirection,
      byStage,
      topCallers,
    };
  }

  /** A number now and before, with the percent change (gian's rule: 0 → something = +100%). */
  static metric(value: number, previous: number): Metric {
    const trend = value > previous ? "up" : value < previous ? "down" : "neutral";
    if (previous === 0) return { value, previous, change: value > 0 ? 100 : 0, trend };
    return { value, previous, change: Math.round(((value - previous) / previous) * 10_000) / 100, trend };
  }

  /**
   * The window asked for, or null for "all time". from/to win over a preset. A day
   * ("2026-12-01") means the whole business day; a full time is taken as it is.
   */
  window(query: WindowQuery): Window | null {
    if (query.from && query.to) {
      const start = DAY_ONLY.test(query.from) ? BusinessDay.range(query.from).start : new Date(query.from);
      const end = DAY_ONLY.test(query.to) ? BusinessDay.range(query.to).end : new Date(query.to);
      return start <= end ? { start, end } : { start: end, end: start };
    }
    if (query.range) return BusinessDay.lastDays(PRESET_DAYS[query.range], this.now());
    return null;
  }

  private static label(window: Window): { from: string; to: string } {
    return { from: window.start.toISOString(), to: window.end.toISOString() };
  }

  /**
   * The account comes from the token, never from the request. An owner may open any of its
   * properties; a team member only the ones they are assigned to.
   */
  static scope(ctx: AuthContext, hid: string): PropertyScope {
    if (!ctx.canOpenProperty(hid)) {
      throw new ForbiddenError("You don't have access to this property", { code: "PROPERTY_ACCESS_DENIED" });
    }
    return { ndid: ctx.ndid, hid };
  }
}
