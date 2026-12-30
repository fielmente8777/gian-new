import { randomUUID } from "node:crypto";

import { OpenAiAdsApiError } from "../../../integrations/openai-ads/openai-ads-api.error.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { AdsDataStore, LinkStore, SyncRun, SyncRunStore } from "../types/chatgpt-ads.types.js";
import type { SyncQueueService } from "./sync-queue.service.js";
import { SyncFailure, type SyncService } from "./sync.service.js";

const POLL_MS = 15_000;
const HEARTBEAT_MS = 30_000;
/** a running run without a heartbeat for this long has lost its worker and is taken again */
const STALE_MS = 3 * 60_000;
const BETWEEN_RUNS_MS = 2_000;
/** after Google Ads' daily sync (04:00), so the two don't start together */
const DAILY_HOUR_IST = 5;
const DAILY_CHECK_MS = 30 * 60_000;
const LINKS_PAGE = 100;

/**
 * Runs queued syncs inside the API process and queues every account once a day. The same rules as
 * google-ads' worker: a run is claimed in the database before it starts (safe with several servers),
 * and nothing is ever thrown out of a timer.
 */
export class SyncWorker {
  private readonly id = `cgpt-${randomUUID().slice(0, 8)}`;
  private pollTimer: NodeJS.Timeout | null = null;
  private dailyTimer: NodeJS.Timeout | null = null;
  private firstTimer: NodeJS.Timeout | null = null;
  private busy = 0;
  private stopped = true;
  private dailyRunning = false;

  constructor(
    private readonly runs: SyncRunStore,
    private readonly links: LinkStore,
    private readonly data: AdsDataStore,
    private readonly sync: SyncService,
    private readonly queue: SyncQueueService,
    private readonly logger: Logger,
    private readonly concurrency: number,
  ) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.pollTimer = setInterval(() => this.kick(), POLL_MS).unref();
    // the first daily check waits so a deploy's boot isn't slowed down
    this.firstTimer = setTimeout(() => void this.queueDaily(), 3 * 60_000).unref();
    this.dailyTimer = setInterval(() => void this.queueDaily(), DAILY_CHECK_MS).unref();
    this.kick();
  }

  stop(): void {
    this.stopped = true;
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.dailyTimer) clearInterval(this.dailyTimer);
    if (this.firstTimer) clearTimeout(this.firstTimer);
    this.pollTimer = this.dailyTimer = this.firstTimer = null;
  }

  /** Fills the free slots; called on a timer and right after a run is queued. */
  kick(): void {
    if (this.stopped) return;
    while (this.busy < this.concurrency) {
      this.busy++;
      void this.slot().finally(() => {
        this.busy--;
      });
    }
  }

  private async slot(): Promise<void> {
    while (!this.stopped) {
      try {
        const run = await this.runs.claim(this.id, new Date(Date.now() - STALE_MS));
        if (!run) return;
        await this.process(run);
      } catch (err) {
        this.logger.error({ err }, "chatgpt ads: could not work through the sync queue");
        return;
      }
      await new Promise((r) => setTimeout(r, BETWEEN_RUNS_MS).unref());
    }
  }

  async process(run: SyncRun): Promise<void> {
    const { accountId, connectionId } = run;
    const state = { error: null, warnings: [] as string[] };
    await this.links.setSync(accountId, connectionId, { ...state, status: "running", at: new Date() }, false);
    const beat = setInterval(() => void this.runs.heartbeat(run.id).catch(() => undefined), HEARTBEAT_MS).unref();
    try {
      const counts = await this.sync.run(run, () => this.runs.heartbeat(run.id));
      await this.runs.finish(run.id, { status: "done", counts, error: null, errorCode: null });
      await this.links.setSync(
        accountId,
        connectionId,
        { ...state, status: "done", at: new Date(), warnings: counts.warnings },
        true,
      );
      this.logger.info(
        { accountId, trigger: run.trigger, counts: { ...counts, warnings: counts.warnings.length } },
        "chatgpt ads: synced",
      );
    } catch (err) {
      const known = err instanceof SyncFailure;
      const code = known ? err.code : "FAILED";
      const error = known ? err.message : "The sync failed. It is tried again by itself tomorrow.";
      if (known) this.logger.warn({ accountId, code }, "chatgpt ads: sync failed");
      else this.logger.error({ accountId, reason: OpenAiAdsApiError.words(err), err }, "chatgpt ads: sync crashed");
      await this.runs.finish(run.id, { status: "failed", counts: null, error, errorCode: code });
      await this.links.setSync(accountId, connectionId, { ...state, status: "failed", at: new Date(), error }, false);
    } finally {
      clearInterval(beat);
    }
    // disconnected while a save was on its way: leave nothing behind
    if (!(await this.links.find(accountId))) await this.data.purge(accountId);
  }

  /** Queues today's sync of every working account (the database refuses repeats). */
  async queueDaily(now: Date = new Date()): Promise<number> {
    if (this.dailyRunning || this.stopped) return 0;
    if (new Date(now.getTime() + 330 * 60_000).getUTCHours() < DAILY_HOUR_IST) return 0;
    this.dailyRunning = true;
    let queued = 0;
    try {
      let after: string | null = null;
      for (;;) {
        const page = await this.links.page(after, LINKS_PAGE);
        for (const link of page) {
          try {
            if (await this.queue.daily(link)) queued++;
          } catch (err) {
            this.logger.warn({ err, accountId: link.accountId }, "chatgpt ads: daily sync not queued");
          }
        }
        if (page.length < LINKS_PAGE) break;
        after = page.at(-1)!.accountId;
      }
      if (queued) this.logger.info({ queued }, "chatgpt ads: daily syncs queued");
    } catch (err) {
      this.logger.error({ err }, "chatgpt ads: daily sync check failed");
    } finally {
      this.dailyRunning = false;
    }
    return queued;
  }
}
