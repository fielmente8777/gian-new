import type { AuthContext } from "../../auth/index.js";
import { GoogleAdsInvalidChangeError, GoogleAdsOwnerOnlyError } from "../errors/google-ads.errors.js";
import type { ListQuery } from "../types/ads-data.types.js";
import type { Actor, BreakdownLevel, SummaryLevel, SyncRun } from "../types/google-ads.types.js";
import type { ConnectService } from "./connect.service.js";
import type { GoogleAccess } from "./google-access.js";
import type { InsightsService } from "./insights.service.js";
import type { InsightLevel, InsightView } from "../types/insights.types.js";
import type { LinkService } from "./link.service.js";
import type { ManageService, NewSearchCampaign } from "./manage.service.js";
import type { ReportsService } from "./reports.service.js";
import type { SyncQueueService } from "./sync-queue.service.js";

/** the properties (hids) of a client, from the profiles module */
export type PropertiesOf = (ndid: string) => Promise<string[]>;

/** "Sync" with no account syncs every linked account, up to this many */
const MAX_SYNC_ALL = 10;
/** opening the page syncs an account whose newest data is older than this */
const FRESH_MS = 6 * 3_600_000;

/**
 * The hotel dashboard's Google Ads: everything is scoped to the signed-in client (ndid from the
 * token, never from the request). Reading is open to everyone in the client account; connecting,
 * picking accounts and changing Google Ads need the owner or an admin of the account.
 */
export class HotelGoogleAdsService {
  constructor(
    private readonly google: GoogleAccess,
    private readonly connect: ConnectService,
    private readonly links: LinkService,
    private readonly reports: ReportsService,
    private readonly queue: SyncQueueService,
    private readonly manage: ManageService,
    private readonly properties: PropertiesOf,
    private readonly insightsService?: InsightsService,
    /** days the page-open sync fetches: a few normally, the full window the first time */
    private readonly openDays: { normal: number; first: number } = { normal: 3, first: 90 },
  ) {}

  async status(auth: AuthContext) {
    const [accounts, connections] = await Promise.all([
      this.reports.accounts(auth.ndid),
      this.connect.list({ ndid: auth.ndid, kind: "hotel" }),
    ]);
    return {
      configured: this.google.configured,
      connected: accounts.length > 0,
      canManage: auth.isAdmin,
      accounts,
      connections: connections.map((c) => ({
        id: c.id,
        googleEmail: c.googleEmail,
        status: c.status,
        lastError: c.lastError,
        lastErrorCode: c.lastErrorCode,
        accountCount: c.accountCount,
        accountsCheckedAt: c.accountsCheckedAt,
        createdAt: c.createdAt,
      })),
    };
  }

  async startConnect(auth: AuthContext, hid?: string) {
    HotelGoogleAdsService.ownerOnly(auth);
    return this.connect.start(
      "hotel",
      { ndid: auth.ndid, hid: await this.property(auth.ndid, hid) },
      HotelGoogleAdsService.actor(auth),
    );
  }

  async pickable(auth: AuthContext, connectionId: string) {
    HotelGoogleAdsService.ownerOnly(auth);
    const { connection, accounts } = await this.links.pickable(auth.ndid, connectionId);
    return {
      connection: {
        id: connection.id,
        googleEmail: connection.googleEmail,
        status: connection.status,
        lastError: connection.lastError,
        lastErrorCode: connection.lastErrorCode,
        accountsCheckedAt: connection.accountsCheckedAt,
      },
      accounts,
    };
  }

  async refresh(auth: AuthContext, connectionId: string) {
    HotelGoogleAdsService.ownerOnly(auth);
    await this.connect.refresh(connectionId, auth.ndid);
    return this.pickable(auth, connectionId);
  }

  async link(auth: AuthContext, connectionId: string, customerIds: string[], hid?: string) {
    HotelGoogleAdsService.ownerOnly(auth);
    const outcomes = await this.links.linkByHotel(
      auth.ndid,
      await this.property(auth.ndid, hid),
      connectionId,
      customerIds,
      HotelGoogleAdsService.actor(auth),
    );
    return {
      linked: outcomes.map((o) => ({
        customerId: o.link.customerId,
        name: o.link.name,
        syncRunId: o.sync?.id ?? null,
      })),
    };
  }

  async unlink(auth: AuthContext, customerId: string) {
    HotelGoogleAdsService.ownerOnly(auth);
    const { link } = await this.links.unlink(customerId, HotelGoogleAdsService.actor(auth), auth.ndid);
    return { customerId: link.customerId };
  }

  async disconnect(auth: AuthContext, connectionId: string) {
    HotelGoogleAdsService.ownerOnly(auth);
    return this.connect.disconnect(connectionId, HotelGoogleAdsService.actor(auth), auth.ndid);
  }

  // --- reading

  accounts(auth: AuthContext) {
    return this.reports.accounts(auth.ndid);
  }

  async campaigns(auth: AuthContext, accountId: string, query: ListQuery) {
    return this.reports.campaigns((await this.reports.scope(auth.ndid)).scope, accountId, query);
  }

  async adGroups(auth: AuthContext, campaignId: string, query: ListQuery) {
    return this.reports.adGroups((await this.reports.scope(auth.ndid)).scope, campaignId, query);
  }

  async ads(auth: AuthContext, adGroupId: string, query: ListQuery) {
    return this.reports.ads((await this.reports.scope(auth.ndid)).scope, adGroupId, query);
  }

  async summary(auth: AuthContext, level: SummaryLevel, entityId: string, start: string, end: string) {
    return this.reports.summary((await this.reports.scope(auth.ndid)).scope, level, entityId, start, end);
  }

  async devices(auth: AuthContext, level: SummaryLevel, entityId: string, start: string, end: string) {
    return this.reports.devices((await this.reports.scope(auth.ndid)).scope, level, entityId, start, end);
  }

  async breakdown(auth: AuthContext, level: BreakdownLevel, parentId: string, start: string, end: string) {
    return this.reports.breakdown((await this.reports.scope(auth.ndid)).scope, level, parentId, start, end);
  }

  /** keywords, search terms, places, age, gender, hours, networks, conversion actions, overview */
  async insights(
    auth: AuthContext,
    view: InsightView,
    level: InsightLevel,
    entityId: string,
    start: string,
    end: string,
  ) {
    if (!this.insightsService) throw new GoogleAdsInvalidChangeError("These reports are not available.");
    const { scope } = await this.reports.scope(auth.ndid);
    return this.insightsService.read(scope, view, level, entityId, start, end);
  }

  // --- syncing

  /** Queues a sync of one account, or of every linked account; answers at once with the runs. */
  async sync(
    auth: AuthContext,
    input: { accountId?: string; campaignId?: string; days?: number },
  ): Promise<{ runs: SyncRun[] }> {
    const actor = HotelGoogleAdsService.actor(auth);
    if (input.accountId) {
      const link = await this.links.own(auth.ndid, input.accountId);
      return {
        runs: [(await this.queue.manual(link, actor, { campaignId: input.campaignId ?? null, days: input.days })).run],
      };
    }
    if (input.campaignId) throw new GoogleAdsInvalidChangeError("Pick the account of this campaign.");
    const runs: SyncRun[] = [];
    for (const link of (await this.links.list({ ndid: auth.ndid })).slice(0, MAX_SYNC_ALL)) {
      runs.push((await this.queue.manual(link, actor, { days: input.days })).run);
    }
    return { runs };
  }

  /**
   * Called when the hotel opens its Google Ads page: queues a short sync of each linked account
   * whose data is older than 6 hours (at most one per account per 6-hour block, see
   * SyncQueueService.onOpen). An account whose extra reports were never fetched gets the full
   * window once. Answers the runs to follow (also ones already queued or running).
   */
  async syncOnOpen(auth: AuthContext): Promise<{ runs: SyncRun[]; fresh: string[] }> {
    const runs: SyncRun[] = [];
    const fresh: string[] = [];
    const now = Date.now();
    for (const link of (await this.links.list({ ndid: auth.ndid })).slice(0, MAX_SYNC_ALL)) {
      const state = link.lastSync?.status;
      if ((state === "queued" || state === "running") && link.lastSync?.runId) {
        const current = await this.queue.status(link.lastSync.runId, [link.customerId]).catch(() => null);
        if (current) runs.push(current);
        continue;
      }
      const synced = link.lastSyncedAt ? new Date(link.lastSyncedAt).getTime() : 0;
      // the extra reports were fetched by the last run (it counted them), or are saved already
      const hasReports =
        !this.insightsService ||
        typeof link.lastSync?.counts?.insightRows === "number" ||
        (await this.insightsService.hasReports({ ndid: auth.ndid, accountIds: [link.customerId] }));
      if (hasReports && now - synced < FRESH_MS) {
        fresh.push(link.customerId);
        continue;
      }
      const { run } = await this.queue.onOpen(link, hasReports ? this.openDays.normal : this.openDays.first);
      runs.push(run);
    }
    return { runs, fresh };
  }

  async run(auth: AuthContext, runId: string) {
    const ids = (await this.links.list({ ndid: auth.ndid })).map((l) => l.customerId);
    return this.queue.status(runId, ids);
  }

  // --- changing Google Ads (owner and admins)

  async access(auth: AuthContext, accountId: string) {
    const link = await this.links.own(auth.ndid, accountId);
    if (!auth.isAdmin) return { canManage: false, isAdmin: false, reason: null, problem: null };
    return { ...(await this.manage.canEdit(link)), isAdmin: true };
  }

  async setStatus(
    auth: AuthContext,
    accountId: string,
    level: BreakdownLevel,
    ids: string[],
    status: "ENABLED" | "PAUSED",
  ) {
    HotelGoogleAdsService.ownerOnly(auth);
    return this.manage.setStatus(await this.links.own(auth.ndid, accountId), this.by(auth), level, ids, status);
  }

  async setBudget(auth: AuthContext, accountId: string, campaignId: string, dailyBudget: number) {
    HotelGoogleAdsService.ownerOnly(auth);
    return this.manage.setBudget(await this.links.own(auth.ndid, accountId), this.by(auth), campaignId, dailyBudget);
  }

  async locations(auth: AuthContext, accountId: string, q: string) {
    HotelGoogleAdsService.ownerOnly(auth);
    return this.manage.findLocations(await this.links.own(auth.ndid, accountId), q);
  }

  async createCampaign(auth: AuthContext, accountId: string, campaign: NewSearchCampaign, validateOnly: boolean) {
    HotelGoogleAdsService.ownerOnly(auth);
    return this.manage.createSearchCampaign(
      await this.links.own(auth.ndid, accountId),
      this.by(auth),
      campaign,
      validateOnly,
    );
  }

  async changes(auth: AuthContext, accountId: string | undefined, limit: number) {
    if (accountId) await this.links.own(auth.ndid, accountId);
    return this.manage.changes({ ndid: auth.ndid, ...(accountId ? { accountId } : {}) }, limit);
  }

  private by(auth: AuthContext) {
    // a staff member working in the client's account is logged under their own email
    return { email: auth.actor?.email ?? auth.email, via: "dashboard" as const };
  }

  /** the property asked for if it is the client's, else the first one */
  private async property(ndid: string, hid?: string): Promise<string> {
    const hids = await this.properties(ndid);
    if (hid && hids.includes(hid)) return hid;
    if (hid) throw new GoogleAdsInvalidChangeError("This property is not part of your account.");
    const first = hids[0];
    if (!first) throw new GoogleAdsInvalidChangeError("Your account has no property yet.");
    return first;
  }

  static actor(auth: AuthContext): Actor {
    // a staff member working in the client's account is recorded as themselves
    return auth.actor
      ? { type: "admin", id: auth.actor.sub, email: auth.actor.email }
      : { type: "hotel", id: auth.userId, email: auth.email };
  }

  static ownerOnly(auth: AuthContext): void {
    if (!auth.isAdmin) throw new GoogleAdsOwnerOnlyError();
  }
}
