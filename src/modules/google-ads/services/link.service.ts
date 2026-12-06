import type { Logger } from "../../../shared/logger/logger.js";
import {
  GoogleAdsAccountManagedError,
  GoogleAdsAccountNotFoundError,
  GoogleAdsAccountNotLinkedError,
  GoogleAdsAccountTakenError,
  GoogleAdsConnectionNotFoundError,
  GoogleAdsInvalidChangeError,
  GoogleAdsManagerAccountError,
} from "../errors/google-ads.errors.js";
import type { LegacyStore } from "../repositories/legacy.repository.js";
import type { AdsDataStore } from "../types/ads-data.types.js";
import type {
  AccountLink,
  Actor,
  ConnectionStore,
  DirectoryEntry,
  DirectoryStore,
  LinkStore,
  LinkTarget,
  StoredConnection,
  SyncRun,
  SyncRunStore,
} from "../types/google-ads.types.js";
import type { SyncQueueService } from "./sync-queue.service.js";

/** a hotel picks at most this many accounts at once */
const MAX_PICK = 10;

/** One account of a hotel's own sign-in, as the hotel's picker shows it. */
export interface PickableAccount {
  customerId: string;
  name: string | null;
  currency: string | null;
  manager: boolean;
  testAccount: boolean;
  status: string | null;
  /**
   * available: the hotel can pick it; linked: already theirs; taken: another business has it
   * (no name shown); managed: Eazotel manages it (staff link it); manager: holds other accounts
   */
  state: "available" | "linked" | "taken" | "managed" | "manager";
}

export interface LinkOutcome {
  link: AccountLink;
  /** the client it was moved away from, if any */
  movedFrom: LinkTarget | null;
  /** what was removed from that client's dashboard */
  removed: Record<string, number> | null;
  sync: SyncRun | null;
}

/**
 * Which client each Google Ads account belongs to (google_ads_links), and the copy of its data
 * under that client (gian's googleads* collections). The rules:
 *  - one account, one client property (unique index);
 *  - staff (admin console) link any account a connected sign-in reaches, and can move it: the
 *    old client's copy of the data is deleted at once;
 *  - a hotel links only accounts its own sign-in reaches, never one another business has, and
 *    never one Eazotel's agency sign-in reaches (Eazotel manages those);
 *  - unlinking deletes the client's copy of the data, so nothing stays visible by accident.
 * After every link the first sync is queued.
 */
export class LinkService {
  constructor(
    private readonly links: LinkStore,
    private readonly directory: DirectoryStore,
    private readonly connections: ConnectionStore,
    private readonly runs: SyncRunStore,
    private readonly data: AdsDataStore,
    private readonly legacy: LegacyStore,
    private readonly queue: SyncQueueService,
    private readonly logger: Logger,
  ) {}

  /** Staff: link (or move) an account to a client property. */
  async linkByStaff(customerId: string, target: LinkTarget, actor: Actor): Promise<LinkOutcome> {
    const route = await this.bestRoute(customerId);
    return this.attach(route, target, actor, "agency");
  }

  /** The accounts a hotel's own sign-in reaches, marked with what the hotel may do with each. */
  async pickable(
    ndid: string,
    connectionId: string,
  ): Promise<{ connection: StoredConnection; accounts: PickableAccount[] }> {
    const connection = await this.hotelConnection(ndid, connectionId);
    const entries = await this.directory.find({ connectionIds: [connection.id], includeManagers: true });
    const ids = entries.map((e) => e.customerId);
    const [links, allRoutes] = await Promise.all([
      this.links.list({ customerIds: ids }),
      this.directory.find({ customerIds: ids }),
    ]);
    const linkById = new Map(links.map((l) => [l.customerId, l]));
    const managed = new Set(allRoutes.filter((r) => r.connectionKind === "agency").map((r) => r.customerId));
    const accounts = entries.map((e): PickableAccount => {
      const link = linkById.get(e.customerId);
      const state: PickableAccount["state"] = e.manager
        ? "manager"
        : link && link.ndid === ndid
          ? "linked"
          : link
            ? "taken"
            : managed.has(e.customerId)
              ? "managed"
              : "available";
      return {
        customerId: e.customerId,
        name: e.name,
        currency: e.currency,
        manager: e.manager,
        testAccount: e.testAccount,
        status: e.status,
        state,
      };
    });
    const order = { available: 0, linked: 1, managed: 2, taken: 3, manager: 4 };
    accounts.sort((a, b) => order[a.state] - order[b.state] || (a.name ?? "").localeCompare(b.name ?? ""));
    return { connection, accounts };
  }

  /** A hotel links accounts of its own sign-in to one of its properties. */
  async linkByHotel(
    ndid: string,
    hid: string,
    connectionId: string,
    customerIds: string[],
    actor: Actor,
  ): Promise<LinkOutcome[]> {
    const wanted = [...new Set(customerIds)];
    if (wanted.length === 0 || wanted.length > MAX_PICK)
      throw new GoogleAdsInvalidChangeError(`Pick 1 to ${MAX_PICK} accounts.`);
    const connection = await this.hotelConnection(ndid, connectionId);
    const entries = await this.directory.find({
      connectionIds: [connection.id],
      customerIds: wanted,
      includeManagers: true,
    });
    // every account is checked before anything is linked: all or nothing
    const plan: DirectoryEntry[] = [];
    for (const id of wanted) {
      const entry = entries.find((e) => e.customerId === id);
      if (!entry)
        throw new GoogleAdsAccountNotFoundError("This Google sign-in can't reach that account. Refresh the list.");
      if (entry.manager) throw new GoogleAdsManagerAccountError();
      const routes = await this.directory.routesTo(id);
      if (routes.some((r) => r.connectionKind === "agency")) throw new GoogleAdsAccountManagedError();
      const existing = await this.links.find(id);
      if (existing && existing.ndid !== ndid) throw new GoogleAdsAccountTakenError();
      plan.push(entry);
    }
    const out: LinkOutcome[] = [];
    for (const entry of plan) out.push(await this.attach(entry, { ndid, hid }, actor, "hotel"));
    return out;
  }

  /** Unlinks an account; the client's copy of its data is deleted. */
  async unlink(
    customerId: string,
    actor: Actor,
    owner?: string,
  ): Promise<{ link: AccountLink; removed: Record<string, number> }> {
    const link = await this.links.find(customerId);
    if (!link || (owner !== undefined && link.ndid !== owner)) throw new GoogleAdsAccountNotLinkedError();
    // a hotel can't drop an account Eazotel linked for it
    if (owner !== undefined && link.source === "agency") throw new GoogleAdsAccountManagedError();
    await this.links.remove(customerId);
    await this.runs.cancelQueued(customerId);
    const removed = await this.data.removeAccount(link.ndid, customerId);
    await this.flagIfEmpty(link);
    this.logger.info({ customerId, ndid: link.ndid, by: actor.email, removed }, "google ads: account unlinked");
    return { link, removed };
  }

  /** Before a sign-in is disconnected: its links move to another sign-in, or are unlinked. */
  async afterDisconnect(connection: StoredConnection, actor: Actor): Promise<{ unlinked: number; moved: number }> {
    let unlinked = 0;
    let moved = 0;
    for (const link of await this.links.list({ connectionId: connection.id })) {
      const other = (await this.directory.routesTo(link.customerId)).find(
        (r) =>
          r.connectionId !== connection.id && !r.missing && (r.connectionKind === "agency" || link.source === "hotel"),
      );
      const otherConnection = other ? await this.connections.findById(other.connectionId) : null;
      const usable =
        other &&
        otherConnection &&
        otherConnection.status === "active" &&
        (otherConnection.kind === "agency" || otherConnection.ndid === link.ndid);
      if (usable && other) {
        await this.links.setRoute(link.customerId, other.connectionId, other.loginCustomerId);
        moved++;
      } else if (connection.kind === "hotel") {
        await this.unlink(link.customerId, actor);
        unlinked++;
      }
      // an agency link with no other route stays linked (data kept); syncs say "connect again"
    }
    return { unlinked, moved };
  }

  /** Links of a client, or every link (staff screens). */
  async list(query: { ndid?: string; customerIds?: string[]; search?: string } = {}): Promise<AccountLink[]> {
    return this.links.list(query);
  }

  async find(customerId: string): Promise<AccountLink | null> {
    return this.links.find(customerId);
  }

  /** The link, if it belongs to this client (hotel screens). */
  async own(ndid: string, customerId: string): Promise<AccountLink> {
    const link = await this.links.find(customerId);
    if (!link || link.ndid !== ndid) throw new GoogleAdsAccountNotLinkedError();
    return link;
  }

  private async attach(
    entry: DirectoryEntry,
    target: LinkTarget,
    actor: Actor,
    source: "agency" | "hotel",
  ): Promise<LinkOutcome> {
    if (entry.manager) throw new GoogleAdsManagerAccountError();
    const connection = await this.connections.findById(entry.connectionId);
    if (!connection || connection.status === "revoked") throw new GoogleAdsConnectionNotFoundError();

    const existing = await this.links.find(entry.customerId);
    let movedFrom: LinkTarget | null = null;
    let removed: Record<string, number> | null = null;
    if (existing && existing.ndid !== target.ndid) {
      if (source === "hotel") throw new GoogleAdsAccountTakenError();
      // moving: the old client stops seeing it now, not after the next sync
      await this.runs.cancelQueued(entry.customerId);
      removed = await this.data.removeAccount(existing.ndid, entry.customerId);
      movedFrom = { ndid: existing.ndid, hid: existing.hid };
    }

    const link = await this.links.save({
      customerId: entry.customerId,
      ndid: target.ndid,
      hid: target.hid,
      connectionId: entry.connectionId,
      loginCustomerId: entry.loginCustomerId,
      name: entry.name,
      currency: entry.currency,
      timeZone: entry.timeZone,
      source,
      linkedBy: actor,
      linkedAt: new Date(),
    });
    await this.data.writeAccount({
      ndid: target.ndid,
      customerId: entry.customerId,
      googleAccountId: connection.googleAccountId,
      managerAccountId: entry.loginCustomerId,
      name: entry.name,
      currency: entry.currency,
      timeZone: entry.timeZone,
      status: entry.status,
      testAccount: entry.testAccount,
    });
    await this.legacy.setIntegrationFlag(target.ndid, target.hid, true);
    if (existing && movedFrom) await this.flagIfEmpty(existing);

    let sync: SyncRun | null = null;
    try {
      sync = (await this.queue.afterLink(link, actor)).run;
    } catch (err) {
      this.logger.warn({ err, customerId: link.customerId }, "google ads: first sync not queued");
    }
    return { link: (await this.links.find(link.customerId)) ?? link, movedFrom, removed, sync };
  }

  /** The way staff reach an account: an agency sign-in first, then any active one. */
  private async bestRoute(customerId: string): Promise<DirectoryEntry> {
    const routes = (await this.directory.routesTo(customerId)).filter((r) => !r.missing);
    for (const route of routes) {
      const connection = await this.connections.findById(route.connectionId);
      if (connection && connection.status !== "revoked") return route;
    }
    throw new GoogleAdsAccountNotFoundError();
  }

  private async hotelConnection(ndid: string, connectionId: string): Promise<StoredConnection> {
    const connection = await this.connections.findById(connectionId);
    if (!connection || connection.kind !== "hotel" || connection.ndid !== ndid || connection.status === "revoked") {
      throw new GoogleAdsConnectionNotFoundError();
    }
    return connection;
  }

  /** the Integrations card goes off when the client has no account left */
  private async flagIfEmpty(link: AccountLink): Promise<void> {
    const left = await this.links.list({ ndid: link.ndid });
    if (left.length === 0) await this.legacy.setIntegrationFlag(link.ndid, link.hid, false).catch(() => undefined);
  }
}
