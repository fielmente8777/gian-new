import {
  GoogleNotConnectedError,
  GoogleNotConfiguredError,
  StaffAnalyticsConnectionsRepository,
  type StaffAnalyticsReportsService,
} from "../../google-analytics/index.js";
import type { AdminClientStates, ClientState, ClientStateCounts } from "./admin-client-states.service.js";
import {
  GoogleAdsAccountNotLinkedError,
  type AccountFilter,
  type AccountLink,
  type Actor,
  type BreakdownLevel,
  type LinkTarget,
  type NewSearchCampaign,
  type StaffGoogleAdsService,
} from "../../google-ads/index.js";
import type { ProfileRecord, ProfilesPort } from "../../profiles/index.js";
import { ClientNotFoundError, GoogleAdsAccountOutOfScopeError, PropertyNotFoundError } from "../errors/admin.errors.js";
import type { AdminRecord } from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";
import { AdminPermissions } from "./admin-permissions.service.js";

/** A client property with the names staff recognise. */
export interface NamedTarget extends LinkTarget {
  hotelName: string | null;
  propertyName: string | null;
}

interface ListQuery {
  page: number;
  limit: number;
  search?: string;
  status?: "active" | "enabled" | "paused" | "all";
}

/**
 * The admin console's Google Ads screen (permission google_ads.manage, advanced). Adds what the
 * google-ads module leaves to the admin side: client names, the staff member's property scope
 * (an admin with assigned properties links and changes only their clients' accounts; super admins
 * everything) and the audit log. Everyone with the permission sees every account, because the
 * account to link usually isn't linked to anyone yet.
 */
export class AdminGoogleAdsService {
  constructor(
    private readonly ads: StaffGoogleAdsService,
    private readonly profiles: ProfilesPort,
    private readonly audit: AdminAuditService,
    private readonly states?: AdminClientStates,
    private readonly analyticsConnections: Pick<StaffAnalyticsConnectionsRepository, "listAll"> = new StaffAnalyticsConnectionsRepository(),
    private readonly analyticsReader: Pick<StaffAnalyticsReportsService, "all"> | null = null,
  ) {}

  /**
   * Every hotel property's Google Analytics connection (read only), with its client's subscription
   * state; `state` keeps one state, `search` matches hotel, property, Google email, property id or ndid.
   * The boxes count the rows matching the search, whatever state is picked. Admins see only their properties.
   */
  async analytics(admin: AdminRecord, query: { search?: string; state?: ClientState }) {
    const scope = AdminPermissions.propertyScope(admin);
    const states = this.states ? await this.states.states() : null;
    const stateOf = (ndid: string | null): ClientState => (ndid && states?.get(ndid)) || "none";
    const words = (query.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const matching = (await this.analyticsConnections.listAll())
      .filter((r) => !scope || (r.ndid !== null && scope.get(r.ndid)?.has(r.hid)))
      .filter((r) => {
        const text = [r.hotelName, r.propertyName, r.googleEmail, r.propertyId, r.ndid, r.hid].join(" ").toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .map((r) => ({ ...r, clientState: stateOf(r.ndid) }));
    const stateCounts: ClientStateCounts = { all: matching.length, active: 0, ending: 0, ended: 0, stopped: 0, none: 0 };
    for (const r of matching) stateCounts[r.clientState] += 1;
    return {
      items: query.state ? matching.filter((r) => r.clientState === query.state) : matching,
      stateCounts,
    };
  }

  /** One property's Analytics page. Only a connection this admin sees in the list above. */
  async analyticsReports(admin: AdminRecord, ndid: string, hid: string, range: { startDate: string; endDate: string }) {
    if (!this.analyticsReader) throw new GoogleNotConfiguredError();
    const row = (await this.analytics(admin, {})).items.find((r) => r.ndid === ndid && r.hid === hid);
    if (!row?.googleEmail || !row.propertyId) throw new GoogleNotConnectedError();
    const connection = { email: row.googleEmail, propertyId: row.propertyId };
    return { connection: row, reports: await this.analyticsReader.all({ ndid, hid }, connection, range) };
  }

  async overview() {
    const overview = await this.ads.overview();
    const ndids = [
      ...overview.connections.map((c) => c.ndid),
      ...overview.legacyLogins.flatMap((l) => l.hotels.map((h) => h.ndid)),
    ].filter((n): n is string => Boolean(n));
    const names = await this.names(ndids);
    return {
      ...overview,
      connections: overview.connections.map((c) => ({
        ...c,
        hotelName: c.ndid ? (names.get(c.ndid)?.hotelName ?? null) : null,
      })),
      legacyLogins: overview.legacyLogins.map((l) => ({
        ...l,
        hotels: l.hotels.map((h) => ({ ...h, hotelName: names.get(h.ndid)?.hotelName ?? null })),
      })),
    };
  }

  async accounts(query: { search?: string; filter: AccountFilter; page: number; limit: number; state?: ClientState }) {
    const { state, ...rest } = query;
    const states = this.states ? await this.states.states() : null;
    const stateOf = (ndid: string): ClientState => states?.get(ndid) ?? "none";
    const page = await this.ads.accounts({ ...rest, ...(state && states ? { linkedTo: (n) => stateOf(n) === state } : {}) });
    const names = await this.names(page.items.map((r) => r.link?.ndid).filter((n): n is string => Boolean(n)));
    // the state boxes: accounts linked to a client in each state (same search and filter), first page only
    let stateCounts: ClientStateCounts | undefined;
    if (states && rest.page === 1) {
      const every = await this.ads.accounts({ ...rest, page: 1, limit: Number.MAX_SAFE_INTEGER });
      stateCounts = { all: 0, active: 0, ending: 0, ended: 0, stopped: 0, none: 0 };
      for (const row of every.items) {
        if (!row.link) continue;
        stateCounts.all += 1;
        stateCounts[stateOf(row.link.ndid)] += 1;
      }
    }
    return {
      ...page,
      items: page.items.map((r) => ({
        ...r,
        link: r.link ? this.namedLink(r.link, names) : null,
        clientState: r.link ? stateOf(r.link.ndid) : null,
      })),
      ...(stateCounts ? { stateCounts } : {}),
    };
  }

  async account(admin: AdminRecord, customerId: string) {
    const row = await this.ads.account(customerId);
    if (!row) return null;
    if (row.link) this.inScope(admin, row.link);
    const names = await this.names(row.link ? [row.link.ndid] : []);
    return { ...row, link: row.link ? this.namedLink(row.link, names) : null, runs: await this.ads.runs(customerId) };
  }

  async startAgency(admin: AdminRecord, ip?: string) {
    const out = await this.ads.startAgency(AdminGoogleAdsService.actor(admin));
    await this.record(admin, "google_ads.connect_started", null, {}, ip);
    return out;
  }

  async refreshConnection(admin: AdminRecord, connectionId: string, ip?: string) {
    const result = await this.ads.refreshConnection(connectionId);
    await this.record(
      admin,
      "google_ads.accounts_checked",
      null,
      {
        connectionId,
        accounts: result.accounts,
        added: result.added,
        missing: result.missing,
        skipped: result.skipped.length,
      },
      ip,
    );
    return result;
  }

  async disconnect(admin: AdminRecord, connectionId: string, ip?: string) {
    const result = await this.ads.disconnect(connectionId, AdminGoogleAdsService.actor(admin));
    await this.record(admin, "google_ads.disconnected", null, { connectionId, ...result }, ip);
    return result;
  }

  async importLegacy(admin: AdminRecord, googleAccountId: string, ip?: string) {
    const result = await this.ads.importLegacy(googleAccountId, AdminGoogleAdsService.actor(admin));
    await this.record(
      admin,
      "google_ads.legacy_imported",
      null,
      {
        connectionId: result.connection.id,
        googleEmail: result.connection.googleEmail,
        accounts: result.discovery?.accounts ?? null,
        turnedOff: result.turnedOff,
        problem: result.problem,
      },
      ip,
    );
    return result;
  }

  async turnOffLegacy(admin: AdminRecord, googleAccountId: string, ndid: string, ip?: string) {
    const turnedOff = await this.ads.turnOffLegacyLogin(googleAccountId, ndid);
    await this.record(admin, "google_ads.legacy_turned_off", ndid, { googleAccountId, turnedOff }, ip);
    return { turnedOff };
  }

  async link(admin: AdminRecord, customerId: string, target: LinkTarget, ip?: string) {
    const before = await this.ads.findLink(customerId);
    if (before) this.inScope(admin, before);
    const profile = await this.profiles.findByNdid(target.ndid);
    const scope = AdminPermissions.propertyScope(admin);
    // outside the admin's properties looks the same as a client that doesn't exist
    if (!profile || (scope && !scope.has(profile.ndid))) throw new ClientNotFoundError();
    if (!profile.properties.some((p) => p.hid === target.hid) || (scope && !scope.get(profile.ndid)?.has(target.hid))) {
      throw new PropertyNotFoundError();
    }
    const outcome = await this.ads.link(
      customerId,
      { ndid: profile.ndid, hid: target.hid },
      AdminGoogleAdsService.actor(admin),
    );
    await this.audit.record({
      action: "google_ads.account_linked",
      actorId: admin.id,
      actorEmail: admin.email,
      targetId: profile.ndid,
      changes: {
        link: {
          from: before ? { ndid: before.ndid, hid: before.hid } : null,
          to: { ndid: profile.ndid, hid: target.hid },
        },
      },
      details: { customerId, accountName: outcome.link.name, removedFromOldClient: outcome.removed },
      ip: ip ?? null,
    });
    const names = await this.names([outcome.link.ndid]);
    return { ...outcome, link: this.namedLink(outcome.link, names) };
  }

  async unlink(admin: AdminRecord, customerId: string, ip?: string) {
    const before = await this.ads.findLink(customerId);
    if (before) this.inScope(admin, before);
    const { link, removed } = await this.ads.unlink(customerId, AdminGoogleAdsService.actor(admin));
    await this.audit.record({
      action: "google_ads.account_unlinked",
      actorId: admin.id,
      actorEmail: admin.email,
      targetId: link.ndid,
      changes: { link: { from: { ndid: link.ndid, hid: link.hid }, to: null } },
      details: { customerId, accountName: link.name, removed },
      ip: ip ?? null,
    });
    return { customerId, removed };
  }

  async sync(admin: AdminRecord, customerId: string, days?: number, ip?: string) {
    await this.scoped(admin, customerId);
    const out = await this.ads.sync(customerId, AdminGoogleAdsService.actor(admin), days);
    if (out.created)
      await this.record(
        admin,
        "google_ads.sync_requested",
        out.run.ndid,
        { customerId, runId: out.run.id, days: days ?? null },
        ip,
      );
    return out;
  }

  run(runId: string) {
    return this.ads.run(runId);
  }

  async performance(admin: AdminRecord, customerId: string, start: string, end: string, query: ListQuery) {
    await this.scoped(admin, customerId);
    return this.ads.performance(customerId, start, end, query);
  }

  async adGroups(
    admin: AdminRecord,
    customerId: string,
    campaignId: string,
    start: string,
    end: string,
    query: ListQuery,
  ) {
    await this.scoped(admin, customerId);
    return this.ads.adGroups(customerId, campaignId, start, end, query);
  }

  async access(admin: AdminRecord, customerId: string) {
    await this.scoped(admin, customerId);
    return this.ads.access(customerId);
  }

  async setStatus(
    admin: AdminRecord,
    customerId: string,
    level: BreakdownLevel,
    ids: string[],
    status: "ENABLED" | "PAUSED",
    ip?: string,
  ) {
    const link = await this.scoped(admin, customerId);
    const out = await this.ads.setStatus(customerId, admin.email, level, ids, status);
    await this.record(admin, "google_ads.status_changed", link.ndid, { customerId, level, ids, status }, ip);
    return out;
  }

  async setBudget(admin: AdminRecord, customerId: string, campaignId: string, dailyBudget: number, ip?: string) {
    const link = await this.scoped(admin, customerId);
    const out = await this.ads.setBudget(customerId, admin.email, campaignId, dailyBudget);
    await this.record(
      admin,
      "google_ads.budget_changed",
      link.ndid,
      { customerId, campaignId, dailyBudget: out.dailyBudget },
      ip,
    );
    return out;
  }

  async locations(admin: AdminRecord, customerId: string, q: string) {
    await this.scoped(admin, customerId);
    return this.ads.locations(customerId, q);
  }

  async createCampaign(
    admin: AdminRecord,
    customerId: string,
    campaign: NewSearchCampaign,
    validateOnly: boolean,
    ip?: string,
  ) {
    const link = await this.scoped(admin, customerId);
    const out = await this.ads.createCampaign(customerId, admin.email, campaign, validateOnly);
    if (!validateOnly) {
      await this.record(
        admin,
        "google_ads.campaign_created",
        link.ndid,
        { customerId, campaignId: out.campaignId, name: campaign.name, dailyBudget: campaign.dailyBudget },
        ip,
      );
    }
    return out;
  }

  async changes(admin: AdminRecord, customerId: string, limit: number) {
    await this.scoped(admin, customerId);
    return this.ads.changes(customerId, limit);
  }

  async leadForms(admin: AdminRecord, customerId: string) {
    await this.scoped(admin, customerId);
    return this.ads.leadFormList(customerId);
  }

  async connectLeadForm(admin: AdminRecord, customerId: string, assetId: string, ip?: string) {
    const link = await this.scoped(admin, customerId);
    const out = await this.ads.connectLeadForm(customerId, assetId, admin.email);
    await this.record(
      admin,
      "google_ads.lead_webhook_connected",
      link.ndid,
      { customerId, assetId, connected: out.connected, reason: out.reason },
      ip,
    );
    return out;
  }

  async oldCopies() {
    const copies = await this.ads.staleCopies();
    const names = await this.names(copies.map((c) => c.ndid));
    return copies.map((c) => ({ ...c, hotelName: names.get(c.ndid)?.hotelName ?? null }));
  }

  async removeOldCopy(admin: AdminRecord, ndid: string, customerId: string, ip?: string) {
    const scope = AdminPermissions.propertyScope(admin);
    if (scope && !scope.has(ndid)) throw new GoogleAdsAccountOutOfScopeError();
    const removed = await this.ads.removeStaleCopy(ndid, customerId);
    await this.record(admin, "google_ads.old_copy_removed", ndid, { customerId, removed }, ip);
    return { removed };
  }

  /** The link, when the account is linked to a client in this admin's scope. */
  private async scoped(admin: AdminRecord, customerId: string): Promise<AccountLink> {
    const link = await this.ads.findLink(customerId);
    if (!link) throw new GoogleAdsAccountNotLinkedError();
    this.inScope(admin, link);
    return link;
  }

  private inScope(admin: AdminRecord, link: { ndid: string; hid: string }): void {
    const scope = AdminPermissions.propertyScope(admin);
    if (scope && !scope.get(link.ndid)?.has(link.hid)) throw new GoogleAdsAccountOutOfScopeError();
  }

  private async record(
    admin: AdminRecord,
    action: Parameters<AdminAuditService["record"]>[0]["action"],
    targetId: string | null,
    details: Record<string, unknown>,
    ip?: string,
  ) {
    await this.audit.record({ action, actorId: admin.id, actorEmail: admin.email, targetId, details, ip: ip ?? null });
  }

  private namedLink(link: AccountLink, names: Map<string, ProfileRecord>): AccountLink & { target: NamedTarget } {
    const profile = names.get(link.ndid);
    return {
      ...link,
      target: {
        ndid: link.ndid,
        hid: link.hid,
        hotelName: profile?.hotelName ?? null,
        propertyName: profile?.properties.find((p) => p.hid === link.hid)?.name ?? null,
      },
    };
  }

  /** Profiles of every client mentioned, looked up once. */
  private async names(ndids: string[]): Promise<Map<string, ProfileRecord>> {
    const unique = [...new Set(ndids)];
    if (unique.length === 0) return new Map();
    const page = await this.profiles.list({ ndids: unique, limit: unique.length });
    return new Map(page.items.map((p) => [p.ndid, p]));
  }

  static actor(admin: AdminRecord): Actor {
    return { type: "admin", id: admin.id, email: admin.email };
  }
}
