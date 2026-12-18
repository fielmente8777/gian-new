import { GoogleAdsAccountNotLinkedError, GoogleAdsInvalidChangeError } from "../errors/google-ads.errors.js";
import type { LegacyLogin, LegacyStore } from "../repositories/legacy.repository.js";
import type { AdsDataStore, ListQuery, StaleCopy } from "../types/ads-data.types.js";
import type {
  AccountLink,
  Actor,
  BreakdownLevel,
  ConnectionKind,
  ConnectionStore,
  DirectoryStore,
  LinkTarget,
  Page,
  SyncRun,
} from "../types/google-ads.types.js";
import type { ConnectService } from "./connect.service.js";
import type { GoogleAccess } from "./google-access.js";
import type { LeadFormsService } from "./lead-forms.service.js";
import type { LinkOutcome, LinkService } from "./link.service.js";
import type { ManageService, NewSearchCampaign } from "./manage.service.js";
import type { ReportsService } from "./reports.service.js";
import type { SyncQueueService } from "./sync-queue.service.js";

export type AccountFilter = "all" | "linked" | "unlinked" | "problems";

/** One Google Ads account on the admin screen: where it comes from and who it belongs to. */
export interface StaffAccountRow {
  customerId: string;
  name: string | null;
  currency: string | null;
  timeZone: string | null;
  testAccount: boolean;
  status: string | null;
  /** every sign-in that reaches it */
  routes: { connectionId: string; kind: ConnectionKind; googleEmail: string | null; via: string; missing: boolean }[];
  link: AccountLink | null;
  /** linked, but its last sync failed or no sign-in reaches it any more */
  problem: string | null;
}

/**
 * The admin console's Google Ads screen (google_ads.manage). Staff see every account every
 * connected sign-in reaches (the account to link usually isn't linked yet); the admin module
 * checks property scope before linking or changing one.
 */
export class StaffGoogleAdsService {
  constructor(
    private readonly google: GoogleAccess,
    private readonly connect: ConnectService,
    private readonly links: LinkService,
    private readonly directory: DirectoryStore,
    private readonly connections: ConnectionStore,
    private readonly reports: ReportsService,
    private readonly queue: SyncQueueService,
    private readonly manage: ManageService,
    private readonly leadForms: LeadFormsService,
    private readonly legacy: LegacyStore,
    private readonly data: AdsDataStore,
  ) {}

  get configured(): boolean {
    return this.google.configured;
  }

  async overview() {
    const [connections, rows, legacy] = await Promise.all([this.connect.list(), this.allRows(), this.legacy.logins()]);
    const agency = connections.filter((c) => c.kind === "agency");
    // Google's last word about our access level, from any sign-in
    const accessProblem = connections.find((c) => c.lastErrorCode === "ACCESS_LEVEL_TEST_ONLY")?.lastError ?? null;
    const imported = new Set(agency.map((c) => c.googleAccountId));
    return {
      configured: this.google.configured,
      leadWebhookConfigured: this.leadForms.configured,
      accessProblem,
      connections,
      legacyLogins: legacy.filter((l) => !imported.has(l.googleAccountId)).map(StaffGoogleAdsService.legacyView),
      counts: {
        accounts: rows.length,
        linked: rows.filter((r) => r.link).length,
        unlinked: rows.filter((r) => !r.link).length,
        problems: rows.filter((r) => r.problem).length,
        agencyConnections: agency.length,
        hotelConnections: connections.length - agency.length,
      },
    };
  }

  async accounts(query: {
    search?: string;
    filter: AccountFilter;
    page: number;
    limit: number;
    /** only accounts linked to a client this says yes to (the console's state boxes) */
    linkedTo?: (ndid: string) => boolean;
  }): Promise<Page<StaffAccountRow>> {
    let rows = await this.allRows(query.search);
    const { linkedTo } = query;
    if (linkedTo) rows = rows.filter((r) => r.link && linkedTo(r.link.ndid));
    if (query.filter === "linked") rows = rows.filter((r) => r.link);
    if (query.filter === "unlinked") rows = rows.filter((r) => !r.link);
    if (query.filter === "problems") rows = rows.filter((r) => r.problem);
    const start = (query.page - 1) * query.limit;
    return {
      items: rows.slice(start, start + query.limit),
      page: query.page,
      limit: query.limit,
      total: rows.length,
      hasMore: start + query.limit < rows.length,
    };
  }

  async account(customerId: string): Promise<StaffAccountRow | null> {
    const rows = await this.allRows(undefined, [customerId]);
    return rows[0] ?? null;
  }

  startAgency(actor: Actor) {
    return this.connect.start("agency", null, actor);
  }

  refreshConnection(connectionId: string) {
    return this.connect.refresh(connectionId);
  }

  disconnect(connectionId: string, actor: Actor) {
    return this.connect.disconnect(connectionId, actor);
  }

  importLegacy(googleAccountId: string, actor: Actor) {
    return this.connect.importLegacyAgency(googleAccountId, actor);
  }

  link(customerId: string, target: LinkTarget, actor: Actor): Promise<LinkOutcome> {
    return this.links.linkByStaff(customerId, target, actor);
  }

  unlink(customerId: string, actor: Actor) {
    return this.links.unlink(customerId, actor);
  }

  findLink(customerId: string): Promise<AccountLink | null> {
    return this.links.find(customerId);
  }

  async sync(customerId: string, actor: Actor, days?: number): Promise<{ run: SyncRun; created: boolean }> {
    return this.queue.manual(await this.linked(customerId), actor, { days });
  }

  async runs(customerId: string): Promise<SyncRun[]> {
    return this.queue.history(customerId, 10);
  }

  run(runId: string): Promise<SyncRun> {
    return this.queue.status(runId, null);
  }

  /** The account's numbers for a date range, with its campaigns (a page) and their totals. */
  async performance(customerId: string, start: string, end: string, query: ListQuery) {
    const { scope, link } = await this.reports.accountScope(customerId);
    const prev = StaffGoogleAdsService.previousRange(start, end);
    const [summary, previous, devices, campaigns, breakdown] = await Promise.all([
      this.reports.summary(scope, "account", customerId, start, end),
      // the same number of days just before, for "vs previous period" (as on the hotel dashboard)
      this.reports.summary(scope, "account", customerId, prev.start, prev.end),
      this.reports.devices(scope, "account", customerId, start, end),
      this.reports.campaigns(scope, customerId, query),
      this.reports.breakdown(scope, "campaign", customerId, start, end),
    ]);
    const byId = new Map(breakdown.rows.map((r) => [r.id, r]));
    return {
      link,
      summary,
      previous: { totals: previous.totals, derived: previous.derived, start: prev.start, end: prev.end },
      devices: devices.devices,
      campaigns: {
        ...campaigns,
        items: campaigns.items.map((c) => ({ ...c, metrics: byId.get(c.campaignId) ?? null })),
      },
    };
  }

  /** the period of the same length that ends the day before `start` (YYYY-MM-DD) */
  static previousRange(start: string, end: string): { start: string; end: string } {
    const DAY = 86_400_000;
    const s = Date.parse(`${start}T00:00:00Z`);
    const e = Date.parse(`${end}T00:00:00Z`);
    const days = Math.max(1, Math.round((e - s) / DAY) + 1);
    const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
    return { start: iso(s - days * DAY), end: iso(s - DAY) };
  }

  async adGroups(customerId: string, campaignId: string, start: string, end: string, query: ListQuery) {
    const { scope } = await this.reports.accountScope(customerId);
    const [groups, breakdown] = await Promise.all([
      this.reports.adGroups(scope, campaignId, query),
      this.reports.breakdown(scope, "adgroup", campaignId, start, end),
    ]);
    const byId = new Map(breakdown.rows.map((r) => [r.id, r]));
    return { ...groups, items: groups.items.map((g) => ({ ...g, metrics: byId.get(g.adGroupId) ?? null })) };
  }

  async access(customerId: string) {
    return this.manage.canEdit(await this.linked(customerId));
  }

  async setStatus(
    customerId: string,
    by: string | null,
    level: BreakdownLevel,
    ids: string[],
    status: "ENABLED" | "PAUSED",
  ) {
    return this.manage.setStatus(await this.linked(customerId), { email: by, via: "admin" }, level, ids, status);
  }

  async setBudget(customerId: string, by: string | null, campaignId: string, dailyBudget: number) {
    return this.manage.setBudget(await this.linked(customerId), { email: by, via: "admin" }, campaignId, dailyBudget);
  }

  async locations(customerId: string, q: string) {
    return this.manage.findLocations(await this.linked(customerId), q);
  }

  async createCampaign(customerId: string, by: string | null, campaign: NewSearchCampaign, validateOnly: boolean) {
    return this.manage.createSearchCampaign(
      await this.linked(customerId),
      { email: by, via: "admin" },
      campaign,
      validateOnly,
    );
  }

  async changes(customerId: string, limit: number) {
    return this.manage.changes({ accountId: customerId }, limit);
  }

  async leadFormList(customerId: string) {
    const link = await this.linked(customerId);
    await this.leadForms.ensureKey(link);
    return this.leadForms.list((await this.links.find(customerId)) ?? link);
  }

  async connectLeadForm(customerId: string, assetId: string, by: string | null) {
    return this.leadForms.connect(await this.linked(customerId), assetId, { email: by, via: "admin" });
  }

  /** Copies of accounts that clients hold without a link (left by gian's old connect flow). */
  async staleCopies(): Promise<StaleCopy[]> {
    const links = await this.links.list();
    return this.data.staleCopies(
      links.map((l) => ({ ndid: l.ndid, customerId: l.customerId })),
      500,
    );
  }

  /** Deletes one such copy; refused while the account is linked to that client. */
  async removeStaleCopy(ndid: string, customerId: string): Promise<Record<string, number>> {
    const link = await this.links.find(customerId);
    if (link && link.ndid === ndid) {
      throw new GoogleAdsInvalidChangeError(
        "This account is linked to this client: its data is not an old copy. Unlink it instead.",
      );
    }
    return this.data.removeAccount(ndid, customerId);
  }

  turnOffLegacyLogin(googleAccountId: string, ndid: string): Promise<number> {
    return this.legacy.turnOffLogin(googleAccountId, ndid);
  }

  private async linked(customerId: string): Promise<AccountLink> {
    const link = await this.links.find(customerId);
    if (!link) throw new GoogleAdsAccountNotLinkedError();
    return link;
  }

  /** Every account any connected sign-in reaches, merged with its link; linked accounts no sign-in reaches too. */
  private async allRows(search?: string, customerIds?: string[]): Promise<StaffAccountRow[]> {
    const [entries, links, connections] = await Promise.all([
      this.directory.find({ search, customerIds, includeMissing: true }),
      this.links.list({ search, customerIds }),
      this.connections.list({ status: ["active", "broken"] }),
    ]);
    const connectionById = new Map(connections.map((c) => [c.id, c]));
    const linkById = new Map(links.map((l) => [l.customerId, l]));
    const rows = new Map<string, StaffAccountRow>();
    for (const e of entries) {
      const connection = connectionById.get(e.connectionId);
      if (!connection) continue;
      const row =
        rows.get(e.customerId) ??
        ({
          customerId: e.customerId,
          name: e.name,
          currency: e.currency,
          timeZone: e.timeZone,
          testAccount: e.testAccount,
          status: e.status,
          routes: [],
          link: linkById.get(e.customerId) ?? null,
          problem: null,
        } satisfies StaffAccountRow);
      if (!e.missing && (!row.name || row.routes.every((r) => r.missing))) {
        row.name = e.name ?? row.name;
        row.status = e.status;
      }
      row.routes.push({
        connectionId: e.connectionId,
        kind: connection.kind,
        googleEmail: connection.googleEmail,
        via: e.loginCustomerId === e.customerId ? "direct" : e.loginCustomerId,
        missing: e.missing,
      });
      rows.set(e.customerId, row);
    }
    for (const link of links) {
      if (!rows.has(link.customerId)) {
        rows.set(link.customerId, {
          customerId: link.customerId,
          name: link.name,
          currency: link.currency,
          timeZone: link.timeZone,
          testAccount: false,
          status: null,
          routes: [],
          link,
          problem: null,
        });
      }
    }
    for (const row of rows.values()) {
      if (!row.link) continue;
      if (row.routes.every((r) => r.missing))
        row.problem = "No connected Google sign-in reaches this account any more.";
      else if (row.link.lastSync?.status === "failed") row.problem = row.link.lastSync.error ?? "The last sync failed.";
    }
    return [...rows.values()].sort((a, b) => (a.name ?? a.customerId).localeCompare(b.name ?? b.customerId));
  }

  private static legacyView(l: LegacyLogin) {
    return {
      googleAccountId: l.googleAccountId,
      googleEmail: l.googleEmail,
      hotels: l.hotels,
    };
  }
}
