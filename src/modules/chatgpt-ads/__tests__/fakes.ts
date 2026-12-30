import type { AdsItem, AdsLevel, InsightRow } from "../../../integrations/openai-ads/openai-ads-api.client.js";
import type {
  AccountLink,
  AdsDataStore,
  DateRange,
  LinkStore,
  NewLink,
  NewSyncRun,
  Numbers,
  NumbersFilter,
  SavedItem,
  SyncRun,
  SyncRunStore,
  SyncState,
} from "../types/chatgpt-ads.types.js";

/** chatgpt_ads_links in memory, with the unique account id. */
export class InMemoryLinks implements LinkStore {
  rows = new Map<string, AccountLink>();

  async find(accountId: string) {
    const row = this.rows.get(accountId);
    return row ? { ...row } : null;
  }
  async forProperties(ndid: string, hids: string[]) {
    return [...this.rows.values()].filter((l) => l.ndid === ndid && hids.includes(l.hid));
  }
  async save({ connectionId, ...link }: NewLink) {
    const current = this.rows.get(link.accountId);
    if (current && (current.ndid !== link.ndid || current.hid !== link.hid)) return null;
    const first = { connectionId, lastSync: null, lastSyncedAt: null };
    const row: AccountLink = { ...first, ...current, ...link, status: "active", problem: null };
    this.rows.set(link.accountId, row);
    return { ...row };
  }
  async setInfo(accountId: string, info: Pick<AccountLink, "name" | "currency" | "timezone">) {
    Object.assign(this.rows.get(accountId) ?? {}, info);
  }
  async setSync(accountId: string, connectionId: string, state: SyncState, succeeded: boolean) {
    const row = this.rows.get(accountId);
    if (row?.connectionId === connectionId)
      Object.assign(row, { lastSync: state }, succeeded ? { lastSyncedAt: state.at } : {});
  }
  async setBroken(accountId: string, keySealed: string, problem: string) {
    const row = this.rows.get(accountId);
    if (row?.keySealed === keySealed) Object.assign(row, { status: "broken", problem });
  }
  async remove(accountId: string, ndid: string) {
    return this.rows.get(accountId)?.ndid === ndid && this.rows.delete(accountId);
  }
  async page(after: string | null, limit: number) {
    return [...this.rows.values()]
      .filter((l) => l.status === "active" && (!after || l.accountId > after))
      .sort((a, b) => a.accountId.localeCompare(b.accountId))
      .slice(0, limit);
  }
}

/** chatgpt_ads_sync_runs in memory, with its two unique indexes. */
export class InMemoryRuns implements SyncRunStore {
  rows: (SyncRun & { onceKey?: string })[] = [];

  async enqueue(run: NewSyncRun) {
    const mine = this.rows.filter((r) => r.accountId === run.accountId);
    const existing =
      mine.find((r) => r.status === "queued" || r.status === "running") ??
      (run.onceKey ? mine.find((r) => r.onceKey === run.onceKey) : undefined);
    if (existing) return { run: existing, created: false };
    const row = {
      ...run,
      id: (this.rows.length + 1).toString(16).padStart(24, "0"),
      status: "queued" as const,
      attempts: 0,
      counts: null,
      error: null,
      errorCode: null,
      createdAt: new Date(),
      finishedAt: null,
    };
    this.rows.push(row);
    return { run: row, created: true };
  }
  async claim() {
    const row = this.rows.find((r) => r.status === "queued");
    if (row) row.status = "running";
    return row ?? null;
  }
  async heartbeat() {}
  async finish(id: string, outcome: Partial<SyncRun>) {
    Object.assign(
      this.rows.find((r) => r.id === id)!,
      outcome,
      { finishedAt: new Date() },
    );
  }
  async countManualSince(accountId: string, since: Date) {
    return this.rows.filter((r) => r.accountId === accountId && r.trigger === "manual" && r.createdAt >= since).length;
  }
  async cancelQueued(accountId: string) {
    for (const r of this.rows)
      if (r.accountId === accountId && r.status === "queued")
        Object.assign(r, { status: "failed", errorCode: "DISCONNECTED" });
  }
}

type Owner = Pick<AccountLink, "accountId" | "ndid">;
type Row = InsightRow & { accountId: string; level: AdsLevel };

/** chatgpt_ads_items and chatgpt_ads_daily in memory. */
export class InMemoryData implements AdsDataStore {
  saved = new Map<string, SavedItem & { accountId: string; level: AdsLevel }>();
  days: Row[] = [];

  async saveItems(owner: Owner, level: AdsLevel, items: AdsItem[], parent: { campaignId?: string } = {}) {
    for (const item of items) {
      const at = `${owner.accountId} ${level} ${item.id}`;
      const own = {
        campaignId: level === "campaign" ? item.id : null,
        adGroupId: level === "ad_group" ? item.id : null,
      };
      this.saved.set(at, { ...own, ...this.saved.get(at), ...item, ...parent, accountId: owner.accountId, level });
    }
    for (const row of this.saved.values()) {
      const sibling = row.accountId === owner.accountId && row.level === level;
      if (
        sibling &&
        (!parent.campaignId || row.campaignId === parent.campaignId) &&
        !items.some((i) => i.id === row.id)
      )
        row.status = "removed";
    }
  }
  async placeItems(owner: Owner, level: AdsLevel, rows: InsightRow[]) {
    for (const r of rows) {
      const at = `${owner.accountId} ${level} ${r.id}`;
      const blank = {
        id: r.id,
        name: r.name,
        status: "removed",
        title: null,
        url: null,
        campaignId: null,
        adGroupId: null,
      };
      const row = this.saved.get(at) ?? { ...blank, accountId: owner.accountId, level };
      if (r.campaignId) row.campaignId = r.campaignId;
      if (r.adGroupId) row.adGroupId = r.adGroupId;
      this.saved.set(at, row);
    }
  }
  async saveNumbers(owner: Owner, level: AdsLevel, range: DateRange, rows: InsightRow[]) {
    this.days = this.days.filter(
      (d) => !(d.accountId === owner.accountId && d.level === level && d.date >= range.start && d.date <= range.end),
    );
    this.days.push(...rows.map((r) => ({ ...r, accountId: owner.accountId, level })));
    return rows.length;
  }
  async daily(filter: NumbersFilter, range: DateRange) {
    return this.sum(filter, range, "date").map(([date, n]) => ({ date, ...n }));
  }
  async perItem(filter: NumbersFilter, range: DateRange) {
    return this.sum(filter, range, "id").map(([id, n]) => ({ id, ...n }));
  }
  async items(filter: NumbersFilter) {
    return [...this.saved.values()].filter((row) => InMemoryData.matches(row, filter));
  }
  async lastActivity(filter: NumbersFilter) {
    const days = this.days.filter((d) => InMemoryData.matches(d, filter) && (d.impressions || d.clicks));
    return (
      days
        .map((d) => d.date)
        .sort()
        .at(-1) ?? null
    );
  }
  async purge(accountId: string) {
    this.days = this.days.filter((d) => d.accountId !== accountId);
    for (const [at, row] of this.saved) if (row.accountId === accountId) this.saved.delete(at);
  }

  private sum(filter: NumbersFilter, range: DateRange, by: "date" | "id"): [string, Numbers][] {
    const out = new Map<string, Numbers>();
    for (const d of this.days) {
      if (!InMemoryData.matches(d, filter) || d.date < range.start || d.date > range.end) continue;
      const n = out.get(d[by]) ?? { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionsValue: 0 };
      n.impressions += d.impressions ?? 0;
      n.clicks += d.clicks ?? 0;
      n.cost += d.spend ?? 0;
      n.conversions += d.conversions ?? 0;
      n.conversionsValue += d.conversionsValue ?? 0;
      out.set(d[by], n);
    }
    return [...out].sort(([a], [b]) => a.localeCompare(b));
  }
  private static matches(row: object, filter: object) {
    return Object.entries(filter).every(([k, v]) => (row as Record<string, unknown>)[k] === v);
  }
}

export interface FakeAccount {
  id: string;
  currency?: string;
  timezone?: string;
  /** one row per day and ad: every other level is added up from these */
  ads: {
    campaign: string;
    adGroup: string;
    ad: string;
    date: string;
    impressions: number;
    clicks: number;
    spend: number;
    conversions?: number;
    value?: number;
  }[];
}

/**
 * OpenAI's side as HTTP, in the shapes of developers.openai.com/ads: bearer keys, cursor pages, flat
 * insight rows with Unix start times. The real client runs against it.
 */
export class FakeOpenAi {
  accounts = new Map<string, FakeAccount>();
  requests: { path: string; params: URLSearchParams; init: RequestInit }[] = [];
  /** answers instead of the normal one when it returns something */
  override: ((path: string, params: URLSearchParams) => Response | undefined) | null = null;
  /** OpenAI's page size, small to exercise the cursors */
  pageSize = 2;

  readonly fetch: typeof fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/v1", "");
    this.requests.push({ path, params: url.searchParams, init });
    if (url.origin !== "https://api.ads.openai.com") throw new Error(`called ${url.origin}`);
    const special = this.override?.(path, url.searchParams);
    if (special) return special;
    const key = new Headers(init.headers).get("authorization")?.replace("Bearer ", "") ?? "";
    const account = this.accounts.get(key);
    if (!account) return FakeOpenAi.error(401, `Incorrect API key provided: ${key}. You can find your key at ...`);
    if (path === "/ad_account")
      return Response.json({
        id: account.id,
        name: "Legal Name Pvt Ltd",
        account_name: `${account.id} hotel`,
        currency_code: account.currency ?? "INR",
        timezone: account.timezone ?? "Asia/Kolkata",
        status: "active",
        review: { status: "approved" },
      });
    const names = (pick: (a: FakeAccount["ads"][number]) => string, rows = account.ads) =>
      [...new Set(rows.map(pick))].map((id) => ({
        id,
        name: `name of ${id}`,
        status: "active",
        ...(id.startsWith("ad_")
          ? { creative: { type: "chat_card", title: `title ${id}`, target_url: "https://hotel.example" } }
          : {}),
      }));
    if (path === "/campaigns")
      return this.page(
        names((a) => a.campaign),
        url.searchParams,
      );
    if (path === "/ad_groups") {
      const campaign = url.searchParams.get("campaign_id");
      if (!campaign) return FakeOpenAi.error(400, "campaign_id is required");
      return this.page(
        names(
          (a) => a.adGroup,
          account.ads.filter((a) => a.campaign === campaign),
        ),
        url.searchParams,
      );
    }
    if (path === "/ads")
      return this.page(
        names((a) => a.ad),
        url.searchParams,
      );
    if (path === "/ad_account/insights")
      return this.page(FakeOpenAi.insights(account, url.searchParams), url.searchParams);
    return FakeOpenAi.error(404, "no such path");
  };

  static error(status: number, message: string, headers: Record<string, string> = {}): Response {
    return Response.json({ error: { message, type: "invalid_request_error" } }, { status, headers });
  }

  private page(all: { id: string }[], params: URLSearchParams): Response {
    const from = params.get("after") ? all.findIndex((x) => x.id === params.get("after")) + 1 : 0;
    const data = all.slice(from, from + this.pageSize);
    return Response.json({
      object: "list",
      data,
      first_id: data[0]?.id ?? null,
      last_id: data.at(-1)?.id ?? null,
      has_more: from + this.pageSize < all.length,
    });
  }

  private static insights(account: FakeAccount, params: URLSearchParams) {
    const level = params.get("aggregation_level") as AdsLevel;
    const range = JSON.parse(params.get("time_ranges[]")!) as { since: string; until: string };
    const conversions = params.getAll("fields[]").includes("conversions");
    const own = { campaign: "campaign", ad_group: "adGroup", ad: "ad" }[level] as "campaign" | "adGroup" | "ad";
    const rows = new Map<string, Record<string, unknown> & { id: string }>();
    for (const a of account.ads) {
      if (a.date < range.since || a.date > range.until) continue;
      if (conversions && !a.conversions) continue;
      const id = `${a[own]}:${a.date}`;
      const start = Date.parse(`${a.date}T00:00:00+05:30`) / 1000;
      const row = rows.get(id) ?? {
        id,
        start_time: start,
        end_time: start + 86_400,
        readable_time: a.date,
        [`${level}_id`]: a[own],
      };
      const add = (name: string, value = 0) => (row[name] = Number(row[name] ?? 0) + value);
      if (conversions) {
        add("conversions", a.conversions);
        // OpenAI writes this one as a string
        row.order_created_attributed_sales = String(Number(row.order_created_attributed_sales ?? 0) + (a.value ?? 0));
      } else {
        row[`${level}_name`] = `name of ${a[own]}`;
        if (level !== "campaign") row.campaign_id = a.campaign;
        if (level === "ad") row.ad_group_id = a.adGroup;
        add("impressions", a.impressions);
        add("clicks", a.clicks);
        add("spend", a.spend);
      }
      rows.set(id, row);
    }
    return [...rows.values()];
  }
}
