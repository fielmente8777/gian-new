import { randomUUID } from "node:crypto";

import { GoogleAdsApiError } from "../../../integrations/google-ads/google-ads-api.error.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { LinkStore, SyncRun, SyncRunStore } from "../types/google-ads.types.js";
import type { LegacyStore } from "../repositories/legacy.repository.js";
import { SyncFailure, type SyncService } from "./sync.service.js";
import type { SyncQueueService } from "./sync-queue.service.js";

/** how often an idle worker looks for queued runs */
const POLL_MS = 15_000;
/** a heartbeat at least this often while a run works */
const HEARTBEAT_MS = 30_000;
/** a running run without a heartbeat for this long has lost its worker and is taken again */
const STALE_MS = 3 * 60_000;
/** pause between two runs of one worker slot, to spread Google calls out */
const BETWEEN_RUNS_MS = 2_000;
/** the daily sync is queued once a day, from this hour (India) */
const DAILY_HOUR_IST = 4;
const DAILY_CHECK_MS = 30 * 60_000;
const LINKS_PAGE = 100;

/**
 * Runs queued syncs inside the API process, `concurrency` at a time (default 2), and queues the
 * daily sync of every linked account once a day. Safe with several servers: a run is claimed in
 * the database before it starts, and the daily runs are unique per account per day.
 * Never throws out of a timer: every failure is caught, logged and written on the run.
 */
export class SyncWorker {
  private readonly id = `gads-${randomUUID().slice(0, 8)}`;
  private pollTimer: NodeJS.Timeout | null = null;
  private dailyTimer: NodeJS.Timeout | null = null;
  private busy = 0;
  private stopped = true;
  private dailyRunning = false;

  constructor(
    private readonly runs: SyncRunStore,
    private readonly links: LinkStore,
    private readonly sync: SyncService,
    private readonly queue: SyncQueueService,
    private readonly legacy: LegacyStore,
    private readonly logger: Logger,
    private readonly concurrency: number,
  ) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.pollTimer = setInterval(() => this.kick(), POLL_MS);
    this.pollTimer.unref();
    // the first daily check waits two minutes so a deploy's boot isn't slowed down
    const first = setTimeout(() => void this.queueDaily(), 2 * 60_000);
    first.unref();
    this.dailyTimer = setInterval(() => void this.queueDaily(), DAILY_CHECK_MS);
    this.dailyTimer.unref();
    this.kick();
  }

  stop(): void {
    this.stopped = true;
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.dailyTimer) clearInterval(this.dailyTimer);
    this.pollTimer = this.dailyTimer = null;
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

  /** One slot: takes runs until the queue is empty. */
  private async slot(): Promise<void> {
    while (!this.stopped) {
      let run: SyncRun | null;
      try {
        run = await this.runs.claim(this.id, new Date(Date.now() - STALE_MS));
      } catch (err) {
        this.logger.error({ err }, "google ads: could not read the sync queue");
        return;
      }
      if (!run) return;
      await this.process(run);
      await new Promise((r) => setTimeout(r, BETWEEN_RUNS_MS).unref());
    }
  }

  async process(run: SyncRun): Promise<void> {
    const link = await this.links.find(run.customerId).catch(() => null);
    await this.links
      .setSync(run.customerId, { status: "running", at: new Date(), runId: run.id, error: null, counts: null }, false)
      .catch(() => undefined);
    const beat = setInterval(() => void this.runs.heartbeat(run.id).catch(() => undefined), HEARTBEAT_MS);
    beat.unref();
    try {
      const counts = await this.sync.run(run, () => this.runs.heartbeat(run.id));
      clearInterval(beat);
      const at = new Date();
      await this.runs.finish(run.id, { status: "done", counts, error: null, errorCode: null });
      await this.links.setSync(run.customerId, { status: "done", at, runId: run.id, error: null, counts }, true);
      if (link) await this.legacy.setIntegrationFlag(link.ndid, link.hid, true, at).catch(() => undefined);
      this.logger.info(
        { customerId: run.customerId, trigger: run.trigger, counts: { ...counts, warnings: counts.warnings.length } },
        "google ads: synced",
      );
    } catch (err) {
      clearInterval(beat);
      const code = err instanceof SyncFailure ? err.code : err instanceof GoogleAdsApiError ? err.problem : "FAILED";
      const words = err instanceof SyncFailure ? err.message : GoogleAdsApiError.words(err);
      if (!(err instanceof SyncFailure) && !(err instanceof GoogleAdsApiError)) {
        this.logger.error({ err, customerId: run.customerId }, "google ads: sync crashed");
      } else {
        this.logger.warn({ customerId: run.customerId, code }, "google ads: sync failed");
      }
      await this.runs
        .finish(run.id, { status: "failed", counts: null, error: words, errorCode: code })
        .catch(() => undefined);
      await this.links
        .setSync(run.customerId, { status: "failed", at: new Date(), runId: run.id, error: words, counts: null }, false)
        .catch(() => undefined);
    }
  }

  /** Queues today's sync of every linked account (once a day; the database refuses repeats). */
  async queueDaily(): Promise<number> {
    if (this.dailyRunning || this.stopped) return 0;
    const hourIst = new Date(Date.now() + 330 * 60_000).getUTCHours();
    if (hourIst < DAILY_HOUR_IST) return 0;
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
            this.logger.warn({ err, customerId: link.customerId }, "google ads: daily sync not queued");
          }
        }
        if (page.length < LINKS_PAGE) break;
        after = page[page.length - 1]?.customerId ?? null;
      }
      if (queued) {
        this.logger.info({ queued }, "google ads: daily syncs queued");
        this.kick();
      }
    } catch (err) {
      this.logger.error({ err }, "google ads: daily sync check failed");
    } finally {
      this.dailyRunning = false;
    }
    return queued;
  }
}
