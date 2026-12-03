import { GoogleAdsAccountNotLinkedError } from "../errors/google-ads.errors.js";
import type { AdsDataStore, ListQuery, ReadScope } from "../types/ads-data.types.js";
import type { AccountLink, BreakdownLevel, LinkStore, SummaryLevel } from "../types/google-ads.types.js";

/** Google keeps about 37 months of numbers; older dates are read as that limit */
const OLDEST_DAYS = 1_126;

/**
 * What the Google Ads screens read. Everything comes from our database (the sync keeps it up to
 * date), so a page never waits for Google. Every read is limited to the accounts linked to the
 * client (ReadScope); lists come in pages.
 */
export class ReportsService {
  constructor(
    private readonly links: LinkStore,
    private readonly data: AdsDataStore,
  ) {}

  /** The client's linked accounts and what may be read. */
  async scope(ndid: string): Promise<{ scope: ReadScope; links: AccountLink[] }> {
    const links = await this.links.list({ ndid });
    return { scope: { ndid, accountIds: links.map((l) => l.customerId) }, links };
  }

  /** A scope of one linked account (staff screens). */
  async accountScope(customerId: string): Promise<{ scope: ReadScope; link: AccountLink }> {
    const link = await this.links.find(customerId);
    if (!link) throw new GoogleAdsAccountNotLinkedError();
    return { scope: { ndid: link.ndid, accountIds: [link.customerId] }, link };
  }

  async accounts(ndid: string) {
    const { links } = await this.scope(ndid);
    return links.map((l) => ReportsService.accountView(l));
  }

  async campaigns(scope: ReadScope, accountId: string, query: ListQuery) {
    return this.data.campaigns(scope, accountId, query);
  }

  async adGroups(scope: ReadScope, campaignId: string, query: ListQuery) {
    return this.data.adGroups(scope, campaignId, query);
  }

  async ads(scope: ReadScope, adGroupId: string, query: ListQuery) {
    return this.data.ads(scope, adGroupId, query);
  }

  async summary(scope: ReadScope, level: SummaryLevel, entityId: string, start: string, end: string) {
    const range = ReportsService.range(start, end);
    const [summary, lastActivity] = await Promise.all([
      this.data.summary(scope, level, entityId, range.start, range.end),
      this.data.lastActivity(scope, level, entityId),
    ]);
    return { level, lastActivity, ...summary };
  }

  async devices(scope: ReadScope, level: SummaryLevel, entityId: string, start: string, end: string) {
    const range = ReportsService.range(start, end);
    return { level, devices: await this.data.devices(scope, level, entityId, range.start, range.end) };
  }

  async breakdown(scope: ReadScope, level: BreakdownLevel, parentId: string, start: string, end: string) {
    const range = ReportsService.range(start, end);
    return { level, ...(await this.data.breakdown(scope, level, parentId, range.start, range.end)) };
  }

  /** The shape gian's /google-ads/accounts gave, plus the link and sync state. */
  static accountView(l: AccountLink) {
    return {
      clientCustomerId: l.customerId,
      accountName: l.name,
      currency: l.currency,
      timeZone: l.timeZone,
      hid: l.hid,
      source: l.source,
      linkedAt: l.linkedAt,
      lastSyncedAt: l.lastSyncedAt,
      lastSync: l.lastSync && {
        status: l.lastSync.status,
        at: l.lastSync.at,
        error: l.lastSync.error,
        runId: l.lastSync.runId,
      },
    };
  }

  /** Dates kept inside what Google has; a reversed range is put in order. */
  static range(start: string, end: string): { start: string; end: string } {
    const oldest = new Date(Date.now() - OLDEST_DAYS * 86_400_000).toISOString().slice(0, 10);
    const [a, b] = start <= end ? [start, end] : [end, start];
    return { start: a < oldest ? oldest : a, end: b };
  }
}
