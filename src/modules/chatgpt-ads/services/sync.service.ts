import {
  OpenAiAdsApiClient,
  type AdsLevel,
  type InsightRow,
  type OpenAiAdsApi,
} from "../../../integrations/openai-ads/openai-ads-api.client.js";
import { OpenAiAdsApiError } from "../../../integrations/openai-ads/openai-ads-api.error.js";
import type { SecretBox } from "../../../shared/utils/secret-box.js";
import type {
  AccountLink,
  AdsDataStore,
  DateRange,
  LinkStore,
  SyncCounts,
  SyncRun,
} from "../types/chatgpt-ads.types.js";
import { Days } from "./days.js";

const RUN_LIMIT_MS = 10 * 60_000;
const WINDOW_DAYS = 31;
/** ad groups are listed one campaign at a time: at most this many calls per sync */
const MAX_CAMPAIGNS_LISTED = 100;
const NO_CONVERSIONS = "Conversions are not available for this ad account.";

/** A sync that couldn't finish, with a code the screens can switch on. */
export class SyncFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "SyncFailure";
  }
}

/**
 * One sync run: reads one ChatGPT Ads account and saves it for the screens.
 *   account -> campaigns -> ad groups -> ads -> daily numbers (campaigns, ad groups, ads)
 *
 * The campaign list and numbers must work, or the run fails and the saved copy stays as it was. Ad
 * groups and ads are extras: when OpenAI refuses one, the run goes on with a warning.
 */
export class SyncService {
  constructor(
    private readonly api: OpenAiAdsApi,
    private readonly box: SecretBox,
    private readonly links: LinkStore,
    private readonly data: AdsDataStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async run(run: SyncRun, heartbeat: () => Promise<void>): Promise<SyncCounts> {
    const deadline = Date.now() + RUN_LIMIT_MS;
    const link = await this.connected(run);
    const key = this.key(link);
    /** before every save: the hotel may have disconnected the account while OpenAI was answering */
    const step = async () => {
      if (Date.now() > deadline) throw new SyncFailure("TOO_SLOW", "The sync took longer than 10 minutes and stopped.");
      await this.connected(run);
      await heartbeat();
    };
    const counts: SyncCounts = { campaigns: 0, adGroups: 0, ads: 0, metricRows: 0, warnings: [] };

    try {
      const account = await this.api.account(key);
      if (account.id !== link.accountId)
        throw new SyncFailure(
          "OTHER_ACCOUNT",
          "This key now belongs to another ad account. Connect ChatGPT Ads again.",
        );
      await step();
      await this.links.setInfo(link.accountId, {
        name: account.name,
        currency: account.currency,
        timezone: account.timezone,
      });

      const campaigns = await this.api.campaigns(key);
      await step();
      await this.data.saveItems(link, "campaign", campaigns);
      counts.campaigns = campaigns.length;

      await this.extra(counts, "Ad groups", async () => {
        const live = campaigns.filter((c) => c.status !== "archived");
        for (const campaign of live.slice(0, MAX_CAMPAIGNS_LISTED)) {
          const adGroups = await this.api.adGroups(key, campaign.id);
          await step();
          await this.data.saveItems(link, "ad_group", adGroups, { campaignId: campaign.id });
          counts.adGroups += adGroups.length;
        }
        if (live.length > MAX_CAMPAIGNS_LISTED)
          counts.warnings.push(`Ad groups: only the first ${MAX_CAMPAIGNS_LISTED} campaigns were read.`);
      });

      await this.extra(counts, "Ads", async () => {
        const ads = await this.api.ads(key);
        await step();
        await this.data.saveItems(link, "ad", ads);
        counts.ads = ads.length;
      });

      const today = OpenAiAdsApiClient.dayOf(this.now(), account.timezone);
      const range = { start: Days.add(today, 1 - run.days), end: today };
      const numbers = (level: AdsLevel) => this.numbers(key, link, level, account.timezone, range, today, counts, step);
      await numbers("campaign");
      await this.extra(counts, "Ad group numbers", () => numbers("ad_group"));
      await this.extra(counts, "Ad numbers", () => numbers("ad"));
    } catch (err) {
      if (err instanceof OpenAiAdsApiError) {
        if (err.keyBroken) await this.links.setBroken(link.accountId, link.keySealed, err.message);
        throw new SyncFailure(err.problem, err.message);
      }
      throw err;
    }
    return counts;
  }

  /** The daily numbers of one level: all windows are read first, then saved at once. */
  private async numbers(
    key: string,
    link: AccountLink,
    level: AdsLevel,
    timezone: string,
    range: DateRange,
    today: string,
    counts: SyncCounts,
    step: () => Promise<void>,
  ): Promise<void> {
    const rows = new Map<string, InsightRow>();
    // refused once, it is refused for every level: say it once and stop asking
    const wanted = () => !counts.warnings.includes(NO_CONVERSIONS);
    for (const window of Days.windows(range, WINDOW_DAYS)) {
      for (const row of await this.api.insights(key, { level, report: "delivery", timezone, ...window }))
        rows.set(`${row.id} ${row.date}`, row);
      if (wanted()) {
        const conversions = await this.conversions(key, level, timezone, window, today);
        if (!conversions) counts.warnings.push(NO_CONVERSIONS);
        for (const row of conversions ?? []) SyncService.addConversions(rows, row);
      }
      await step();
    }
    const list = [...rows.values()];
    if (level !== "campaign") await this.data.placeItems(link, level, list);
    counts.metricRows += await this.data.saveNumbers(link, level, range, list);
  }

  /**
   * Conversions need whole days, so OpenAI may refuse a window that ends today: then it is asked up to
   * yesterday. Null when it refuses that too (e.g. no conversion tracking on the account).
   */
  private async conversions(
    key: string,
    level: AdsLevel,
    timezone: string,
    window: DateRange,
    today: string,
  ): Promise<InsightRow[] | null> {
    const ask = (end: string) =>
      this.api.insights(key, { level, report: "conversions", timezone, start: window.start, end });
    const refused = (err: unknown) => err instanceof OpenAiAdsApiError && err.problem === "INVALID_REQUEST";
    try {
      return await ask(window.end);
    } catch (err) {
      if (!refused(err)) throw err;
    }
    if (window.end !== today || window.start === today) return window.end === today ? [] : null;
    try {
      return await ask(Days.add(today, -1));
    } catch (err) {
      if (!refused(err)) throw err;
      return null;
    }
  }

  private static addConversions(rows: Map<string, InsightRow>, c: InsightRow): void {
    const at = `${c.id} ${c.date}`;
    const row = rows.get(at);
    if (row) rows.set(at, { ...row, conversions: c.conversions, conversionsValue: c.conversionsValue });
    else if (c.conversions || c.conversionsValue) rows.set(at, c);
  }

  /** A part the screens can do without: a refusal is a warning, a refused key or "slow down" is not. */
  private async extra(counts: SyncCounts, what: string, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (err) {
      if (!(err instanceof OpenAiAdsApiError) || err.problem === "KEY_INVALID" || err.retryable) throw err;
      counts.warnings.push(`${what}: ${err.message}`);
    }
  }

  private async connected(run: SyncRun): Promise<AccountLink> {
    const link = await this.links.find(run.accountId);
    if (!link || link.connectionId !== run.connectionId)
      throw new SyncFailure("DISCONNECTED", "The account was disconnected.");
    return link;
  }

  private key(link: AccountLink): string {
    try {
      return this.box.open(link.keySealed);
    } catch {
      // CHATGPT_ADS_KEY_SECRET changed: the hotel can only paste the key again
      throw new SyncFailure("KEY_UNREADABLE", "The saved key can't be read any more. Connect ChatGPT Ads again.");
    }
  }
}
