import { ChatGptAdsKeyBrokenError, ChatGptAdsTooManySyncsError } from "../errors/chatgpt-ads.errors.js";
import type { AccountLink, Actor, LinkStore, NewSyncRun, SyncRun, SyncRunStore } from "../types/chatgpt-ads.types.js";

const DAY_MS = 86_400_000;
/** India: the business day of every client so far, as in google-ads */
const IST_OFFSET_MS = 330 * 60_000;
const SYSTEM: Actor = { type: "system", id: null, email: null };

export interface SyncQueueOptions {
  syncDays: number;
  dailySyncDays: number;
  manualPerDay: number;
}

/**
 * Puts syncs in the queue; SyncWorker runs them. A request never waits for OpenAI: it gets the run
 * back at once and the screen follows `lastSync` in GET /status. Asking again while a run waits or works returns that run.
 */
export class SyncQueueService {
  constructor(
    private readonly runs: SyncRunStore,
    private readonly links: LinkStore,
    private readonly options: SyncQueueOptions,
    private readonly kick: () => void,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The first sync of an account, and the one after a new key. */
  async afterConnect(link: AccountLink, actor: Actor): Promise<SyncRun> {
    return (await this.enqueue(link, { trigger: "connect", requestedBy: actor, days: this.options.syncDays })).run;
  }

  /** The Sync button. */
  async manual(link: AccountLink, actor: Actor): Promise<SyncRun> {
    if (link.status === "broken") throw new ChatGptAdsKeyBrokenError();
    const since = new Date(this.now().getTime() - DAY_MS);
    if ((await this.runs.countManualSince(link.accountId, since)) >= this.options.manualPerDay)
      throw new ChatGptAdsTooManySyncsError(this.options.manualPerDay);
    return (await this.enqueue(link, { trigger: "manual", requestedBy: actor, days: this.options.syncDays })).run;
  }

  /** Once per account per India day, whatever the number of ticks or servers. */
  async daily(link: AccountLink): Promise<boolean> {
    const { created } = await this.enqueue(link, {
      trigger: "daily",
      requestedBy: SYSTEM,
      days: this.days(link),
      onceKey: this.india().toISOString().slice(0, 10),
    });
    return created;
  }

  /** The page was opened: at most once per account per 6-hour block of the India day. */
  async onOpen(link: AccountLink): Promise<SyncRun> {
    const india = this.india();
    const block = Math.floor(india.getUTCHours() / 6);
    const queued = await this.enqueue(link, {
      trigger: "open",
      requestedBy: SYSTEM,
      days: this.days(link),
      onceKey: `${india.toISOString().slice(0, 10)}@open${block}`,
    });
    return queued.run;
  }

  /**
   * The last few days, or as far back as the newest sync when it is older than that (a key that was
   * broken for two weeks), so no day is ever skipped.
   */
  private days(link: AccountLink): number {
    if (!link.lastSyncedAt) return this.options.syncDays;
    const missed = Math.ceil((this.now().getTime() - link.lastSyncedAt.getTime()) / DAY_MS);
    return Math.min(this.options.dailySyncDays + missed, 365);
  }

  private india(): Date {
    return new Date(this.now().getTime() + IST_OFFSET_MS);
  }

  private async enqueue(link: AccountLink, run: Omit<NewSyncRun, "accountId" | "ndid" | "connectionId">) {
    const queued = await this.runs.enqueue({
      accountId: link.accountId,
      ndid: link.ndid,
      connectionId: link.connectionId,
      ...run,
    });
    if (queued.created) {
      await this.links.setSync(
        link.accountId,
        link.connectionId,
        { status: "queued", at: this.now(), error: null, warnings: [] },
        false,
      );
      this.kick();
    }
    return queued;
  }
}
