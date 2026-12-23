import { GoogleAdsAccountNotLinkedError, GoogleAdsTooManySyncsError } from "../errors/google-ads.errors.js";
import type { AccountLink, Actor, LinkStore, SyncRun, SyncRunStore, SyncTrigger } from "../types/google-ads.types.js";

const DAY_MS = 86_400_000;
/** India: the business day of every client so far */
const IST_OFFSET_MS = 330 * 60_000;

export interface SyncQueueOptions {
  syncDays: number;
  dailySyncDays: number;
  manualPerDay: number;
}

/**
 * Puts syncs in the queue (google_ads_sync_runs); the SyncWorker runs them in the background.
 * A request never waits for Google: it gets the run back at once (202) and the screen polls
 * `status(runId)`. Asking again while a run is queued or running returns that same run.
 */
export class SyncQueueService {
  constructor(
    private readonly runs: SyncRunStore,
    private readonly links: LinkStore,
    private readonly options: SyncQueueOptions,
    /** wakes the worker (when this process runs one) */
    private readonly kick: () => void,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** A sync someone asked for (hotel's Sync button or staff). Limited per account per day. */
  async manual(
    link: AccountLink,
    actor: Actor,
    options: { campaignId?: string | null; days?: number } = {},
  ): Promise<{ run: SyncRun; created: boolean }> {
    const since = new Date(this.now().getTime() - DAY_MS);
    if ((await this.runs.countManualSince(link.customerId, since)) >= this.options.manualPerDay) {
      throw new GoogleAdsTooManySyncsError(this.options.manualPerDay);
    }
    const days = Math.min(Math.max(options.days ?? this.options.syncDays, 1), 365);
    return this.enqueue(link, "manual", actor, days, options.campaignId ?? null);
  }

  /** The first sync after an account is linked. */
  async afterLink(link: AccountLink, actor: Actor): Promise<{ run: SyncRun; created: boolean }> {
    return this.enqueue(link, "link", actor, this.options.syncDays, null);
  }

  /** The daily sync of one account: once per account per day, whatever the number of ticks or servers. */
  async daily(link: AccountLink): Promise<boolean> {
    const today = this.today();
    const { created } = await this.runs.enqueue({
      customerId: link.customerId,
      ndid: link.ndid,
      trigger: "daily",
      requestedBy: { type: "system", id: null, email: null },
      start: this.daysAgo(this.options.dailySyncDays - 1),
      end: today,
      campaignId: null,
      dailyKey: today,
    });
    return created;
  }

  /**
   * The sync started when the hotel opens its Google Ads page: at most one per account per
   * 6-hour block of the India day (unique `dailyKey`), so opening the page again, two tabs or two
   * servers never queue twice. Not counted against the manual syncs of the day.
   */
  async onOpen(link: AccountLink, days: number): Promise<{ run: SyncRun; created: boolean }> {
    const today = this.today();
    const block = Math.floor(new Date(this.now().getTime() + IST_OFFSET_MS).getUTCHours() / 6);
    const queued = await this.runs.enqueue({
      customerId: link.customerId,
      ndid: link.ndid,
      trigger: "open",
      requestedBy: { type: "system", id: null, email: null },
      start: this.daysAgo(Math.min(Math.max(days, 1), 365) - 1),
      end: today,
      campaignId: null,
      dailyKey: `${today}@open${block}`,
    });
    if (queued.created) {
      await this.links.setSync(
        link.customerId,
        { status: "queued", at: this.now(), runId: queued.run.id, error: null, counts: null },
        false,
      );
      this.kick();
    }
    return queued;
  }

  async status(runId: string, customerIds: string[] | null): Promise<SyncRun> {
    const run = await this.runs.findById(runId);
    // a run of an account the caller can't see looks the same as no run
    if (!run || (customerIds && !customerIds.includes(run.customerId))) throw new GoogleAdsAccountNotLinkedError();
    return run;
  }

  async history(customerId: string, limit = 10): Promise<SyncRun[]> {
    return this.runs.recent(customerId, Math.min(Math.max(limit, 1), 50));
  }

  /** "YYYY-MM-DD" in India */
  today(): string {
    return new Date(this.now().getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
  }

  daysAgo(days: number): string {
    return new Date(this.now().getTime() + IST_OFFSET_MS - days * DAY_MS).toISOString().slice(0, 10);
  }

  private async enqueue(
    link: AccountLink,
    trigger: SyncTrigger,
    actor: Actor,
    days: number,
    campaignId: string | null,
  ) {
    if (!(await this.links.find(link.customerId))) throw new GoogleAdsAccountNotLinkedError();
    const queued = await this.runs.enqueue({
      customerId: link.customerId,
      ndid: link.ndid,
      trigger,
      requestedBy: actor,
      start: this.daysAgo(days - 1),
      end: this.today(),
      campaignId,
    });
    if (queued.created) {
      await this.links.setSync(
        link.customerId,
        { status: "queued", at: this.now(), runId: queued.run.id, error: null, counts: null },
        false,
      );
      this.kick();
    }
    return queued;
  }
}
