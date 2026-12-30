import { randomUUID } from "node:crypto";

import type { OpenAiAdsApi } from "../../../integrations/openai-ads/openai-ads-api.client.js";
import type { SecretBox } from "../../../shared/utils/secret-box.js";
import type { AuthContext } from "../../auth/index.js";
import {
  ChatGptAdsAccountNotFoundError,
  ChatGptAdsAccountTakenError,
  ChatGptAdsNotConfiguredError,
  ChatGptAdsOwnerOnlyError,
  ChatGptAdsPropertyError,
} from "../errors/chatgpt-ads.errors.js";
import type {
  AccountLink,
  Actor,
  AdsDataStore,
  DateRange,
  LinkStore,
  PropertyRef,
  ReportLevel,
  SyncRun,
  SyncRunStore,
} from "../types/chatgpt-ads.types.js";
import type { ReportsService } from "./reports.service.js";
import type { SyncQueueService } from "./sync-queue.service.js";

/** the properties (hids) of a client, first one first, from the profiles module */
export type PropertiesOf = (ndid: string) => Promise<string[]>;

/** opening the page syncs an account whose newest data is older than this */
const FRESH_MS = 6 * 3_600_000;

/**
 * The hotel dashboard's ChatGPT Ads. Everything is scoped to the signed-in client (ndid from the
 * token) and to the properties the person may open. Connecting and disconnecting need the owner or an
 * admin of the account; reading and syncing are open to its team.
 */
export class HotelChatGptAdsService {
  constructor(
    /** null: CHATGPT_ADS_KEY_SECRET not set, nothing can be connected */
    private readonly box: SecretBox | null,
    /** checks a pasted key while someone waits: one try, short timeout */
    private readonly api: OpenAiAdsApi,
    private readonly links: LinkStore,
    private readonly runs: SyncRunStore,
    private readonly data: AdsDataStore,
    private readonly queue: SyncQueueService,
    private readonly reports: ReportsService,
    private readonly properties: PropertiesOf,
  ) {}

  async status(auth: AuthContext, hid?: string) {
    const property = await this.property(auth, hid);
    const accounts = await this.links.forProperties(property.ndid, [property.hid]);
    return {
      configured: this.box !== null,
      connected: accounts.length > 0,
      canManage: auth.isAdmin,
      accounts: accounts.map(HotelChatGptAdsService.view),
    };
  }

  /** Checks the key with OpenAI, which says whose it is; saves it sealed and queues the first sync. */
  async connect(auth: AuthContext, apiKey: string, hid?: string) {
    HotelChatGptAdsService.ownerOnly(auth);
    if (!this.box) throw new ChatGptAdsNotConfiguredError();
    const property = await this.property(auth, hid);
    const account = await this.api.account(apiKey);

    const current = await this.links.find(account.id);
    if (current && (current.ndid !== property.ndid || current.hid !== property.hid))
      throw new ChatGptAdsAccountTakenError(current.ndid === property.ndid);

    const actor = HotelChatGptAdsService.actor(auth);
    const link = await this.links.save({
      accountId: account.id,
      ...property,
      name: account.name,
      currency: account.currency,
      timezone: account.timezone,
      keySealed: this.box.seal(apiKey),
      keyHint: apiKey.slice(-4),
      linkedBy: actor,
      linkedAt: new Date(),
      connectionId: randomUUID(),
    });
    // someone else connected it between the check and the save
    if (!link) throw new ChatGptAdsAccountTakenError(false);
    const run = await this.queue.afterConnect(link, actor);
    return { account: HotelChatGptAdsService.view(link), run: HotelChatGptAdsService.runView(run) };
  }

  /** The key and every synced number are deleted. Nothing changes in ChatGPT Ads itself. */
  async disconnect(auth: AuthContext, accountId: string) {
    HotelChatGptAdsService.ownerOnly(auth);
    const link = await this.own(auth, accountId);
    await this.links.remove(link.accountId, link.ndid);
    await this.runs.cancelQueued(link.accountId);
    await this.data.purge(link.accountId);
    return { accountId: link.accountId };
  }

  async report(auth: AuthContext, accountId: string, level: ReportLevel, entityId: string | null, range: DateRange) {
    const link = await this.own(auth, accountId);
    return {
      accountId: link.accountId,
      level,
      entityId,
      currency: link.currency,
      ...(await this.reports.report(link.accountId, level, entityId, range)),
    };
  }

  async sync(auth: AuthContext, accountId: string) {
    const link = await this.own(auth, accountId);
    return {
      runs: [HotelChatGptAdsService.runView(await this.queue.manual(link, HotelChatGptAdsService.actor(auth)))],
    };
  }

  async syncOnOpen(auth: AuthContext, hid?: string) {
    const property = await this.property(auth, hid);
    const stale = (await this.links.forProperties(property.ndid, [property.hid])).filter(
      (l) => l.status === "active" && (!l.lastSyncedAt || Date.now() - l.lastSyncedAt.getTime() > FRESH_MS),
    );
    const runs: SyncRun[] = [];
    for (const link of stale) runs.push(await this.queue.onOpen(link));
    // a run of this 6-hour block that already ended has nothing to follow
    return {
      runs: runs.filter((r) => r.status === "queued" || r.status === "running").map(HotelChatGptAdsService.runView),
    };
  }

  private async own(auth: AuthContext, accountId: string): Promise<AccountLink> {
    const link = await this.links.find(accountId);
    if (!link || link.ndid !== auth.ndid || !auth.canOpenProperty(link.hid)) throw new ChatGptAdsAccountNotFoundError();
    return link;
  }

  /** The property asked for (else the first the person may open), checked against the account. */
  private async property(auth: AuthContext, hid?: string): Promise<PropertyRef> {
    const hids = await this.properties(auth.ndid);
    const wanted = hid ?? hids.find((h) => auth.canOpenProperty(h));
    if (!wanted || !hids.includes(wanted) || !auth.canOpenProperty(wanted)) throw new ChatGptAdsPropertyError();
    return { ndid: auth.ndid, hid: wanted };
  }

  /** What the screens get: never the key, sealed or not. */
  private static view(link: AccountLink) {
    return {
      accountId: link.accountId,
      name: link.name,
      currency: link.currency,
      timezone: link.timezone,
      keyHint: link.keyHint,
      status: link.status,
      problem: link.problem,
      linkedAt: link.linkedAt,
      linkedBy: link.linkedBy.type === "staff" ? "eazotel" : "hotel",
      lastSync: link.lastSync,
      lastSyncedAt: link.lastSyncedAt,
    };
  }

  private static runView(run: SyncRun) {
    const { id, accountId, trigger, status, counts, error, errorCode, createdAt, finishedAt } = run;
    return { id, accountId, trigger, status, counts, error, errorCode, createdAt, finishedAt };
  }

  private static actor(auth: AuthContext): Actor {
    // Eazotel staff working in the client's account are recorded as themselves
    return auth.actor
      ? { type: "staff", id: auth.actor.sub, email: auth.actor.email }
      : { type: "hotel", id: auth.userId, email: auth.email };
  }

  private static ownerOnly(auth: AuthContext): void {
    if (!auth.isAdmin) throw new ChatGptAdsOwnerOnlyError();
  }
}
