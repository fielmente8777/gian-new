import type { AdsLevel } from "../../../integrations/openai-ads/openai-ads-api.client.js";
import type {
  AdsDataStore,
  DateRange,
  DayNumbers,
  ItemNumbers,
  Numbers,
  NumbersFilter,
  ReportLevel,
  SavedItem,
} from "../types/chatgpt-ads.types.js";
import { Days } from "./days.js";

export interface Rates {
  ctr: number;
  averageCpc: number;
  costPerConversion: number;
  conversionRate: number;
  roas: number;
}

const NONE: Numbers = { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionsValue: 0 };
const KEYS = Object.keys(NONE) as (keyof Numbers)[];
/** no longer in ChatGPT Ads: listed only for dates in which they still had numbers */
const GONE = new Set(["archived", "removed", "deleted"]);

/**
 * Everything the ChatGPT Ads page shows for one selection, in one answer, from our copy. The number
 * names are the Google Ads page's (cost, averageCpc ...), so both pages share their charts.
 */
export class ReportsService {
  constructor(private readonly data: AdsDataStore) {}

  async report(accountId: string, level: ReportLevel, entityId: string | null, range: DateRange) {
    const own = ReportsService.own(accountId, level, entityId);
    const children = ReportsService.children(accountId, level, entityId);
    const [series, before, lastActivity, numbers, items, self] = await Promise.all([
      this.data.daily(own, range),
      this.data.daily(own, Days.before(range)),
      this.data.lastActivity(own),
      this.data.perItem(children, range),
      this.data.items(children),
      own.id ? this.data.items({ accountId, level: own.level, id: own.id }) : [],
    ]);
    return {
      ...ReportsService.period(series),
      previous: ReportsService.period(before),
      lastActivity,
      item: self[0] ? ReportsService.itemView(self[0]) : null,
      children: {
        level: children.level === "ad_group" ? "adgroup" : children.level,
        rows: ReportsService.rows(items, numbers),
      },
    };
  }

  /** the rows whose sum is the selection */
  private static own(accountId: string, level: ReportLevel, entityId: string | null): NumbersFilter {
    if (level === "account" || !entityId) return { accountId, level: "campaign" };
    return { accountId, level: level === "adgroup" ? "ad_group" : "campaign", id: entityId };
  }

  private static children(accountId: string, level: ReportLevel, entityId: string | null): NumbersFilter {
    if (level === "campaign" && entityId) return { accountId, level: "ad_group", campaignId: entityId };
    if (level === "adgroup" && entityId) return { accountId, level: "ad" satisfies AdsLevel, adGroupId: entityId };
    return { accountId, level: "campaign" };
  }

  private static period(series: DayNumbers[]) {
    const totals = { ...NONE };
    for (const day of series) for (const key of KEYS) totals[key] += day[key];
    return {
      totals: ReportsService.tidy(totals),
      derived: ReportsService.rates(totals),
      series: series.map((day) => ({ date: day.date, ...ReportsService.tidy(day) })),
    };
  }

  private static rows(items: SavedItem[], numbers: ItemNumbers[]) {
    const byId = new Map(numbers.map((n) => [n.id, n]));
    const known = new Set(items.map((i) => i.id));
    // numbers of an item no list returned: shown under its id rather than lost from the table
    const unknown = numbers
      .filter((n) => !known.has(n.id))
      .map((n): SavedItem => ({
        id: n.id,
        name: null,
        status: null,
        title: null,
        url: null,
        campaignId: null,
        adGroupId: null,
      }));
    return [...items, ...unknown]
      .filter((item) => byId.has(item.id) || !GONE.has(item.status ?? ""))
      .map((item) => {
        const own = byId.get(item.id) ?? NONE;
        return { ...ReportsService.itemView(item), ...ReportsService.tidy(own), ...ReportsService.rates(own) };
      })
      .sort(
        (a, b) =>
          b.cost - a.cost || b.clicks - a.clicks || b.impressions - a.impressions || a.name.localeCompare(b.name),
      );
  }

  private static itemView(item: SavedItem) {
    return {
      id: item.id,
      name: item.name || item.title || item.id,
      status: item.status,
      title: item.title,
      url: item.url,
    };
  }

  private static rates(n: Numbers): Rates {
    const per = (a: number, b: number) => (b > 0 ? a / b : 0);
    return {
      ctr: per(n.clicks, n.impressions),
      averageCpc: per(n.cost, n.clicks),
      costPerConversion: per(n.cost, n.conversions),
      conversionRate: per(n.conversions, n.clicks),
      roas: per(n.conversionsValue, n.cost),
    };
  }

  /** adding up days leaves tails like 18.419999999999998 */
  private static tidy(n: Numbers): Numbers {
    const round = (value: number) => Math.round(value * 100) / 100;
    return {
      impressions: n.impressions,
      clicks: n.clicks,
      cost: round(n.cost),
      conversions: round(n.conversions),
      conversionsValue: round(n.conversionsValue),
    };
  }
}
