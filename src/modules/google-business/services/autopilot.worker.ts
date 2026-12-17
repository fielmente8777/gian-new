import { randomUUID } from "node:crypto";

import { GianAiClient, type GianAi } from "../../../integrations/gian/gian-ai.client.js";
import { AppError } from "../../../shared/errors/app-error.js";
import type { Logger } from "../../../shared/logger/logger.js";
import { ReviewAlreadyRepliedError } from "../errors/google-business.errors.js";
import type { GoogleBusinessStore } from "../types/google-business.types.js";
import type { GoogleBusinessService } from "./google-business.service.js";

const EVERY_MS = 30 * 60_000;
/** the lease outlives one run, so a second server never starts while this one works */
const LEASE_MS = 25 * 60_000;
/** a run stops here and the rest waits for the next tick */
const RUN_LIMIT_MS = 20 * 60_000;
const PAGE = 50;
/** per listing per run: a hotel that turns it on doesn't flood Google with old reviews */
const MAX_REPLIES_PER_LISTING = 10;
/** only fresh reviews are answered on their own */
const MAX_AGE_MS = 30 * 24 * 60 * 60_000;
const PAUSE_BETWEEN_REPLIES_MS = 1_500;
const PAUSE_BETWEEN_LISTINGS_MS = 2_000;
const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

export interface AutopilotRunResult {
  listings: number;
  replied: number;
  skipped: number;
  stoppedEarly: "rate_limited" | "time_limit" | null;
}

/**
 * Review autopilot: every 30 minutes, for each listing with "Reply automatically" on, reads the
 * newest reviews and answers the fresh unreplied ones with enough stars (AI text from gian,
 * charged to the AI credits; posted on Google). Was gian's autopilotCron.
 *
 * SERVER-SAFETY: production switch (GOOGLE_BUSINESS_AUTOPILOT), one runner (a lease in Mongo),
 * skip while a run is still going, each reply claimed so nothing is posted twice, paced (1.5 s
 * between replies, 2 s between listings), at most 10 replies per listing per run, a 20-minute run
 * limit, a stop on Google's "slow down", and one client's error never stops the others. A client
 * without AI credits is skipped (nothing changes, the next run picks the reviews up).
 */
export class AutopilotWorker {
  private readonly id = `gbp-${randomUUID().slice(0, 8)}`;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly store: GoogleBusinessStore,
    private readonly service: GoogleBusinessService,
    private readonly ai: GianAi,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), EVERY_MS);
    this.timer.unref();
    this.logger.info("google business: review autopilot every 30 minutes");
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One timer tick; never throws. */
  async tick(): Promise<AutopilotRunResult | null> {
    if (this.running || !this.service.configured || !this.ai.configured) return null;
    this.running = true;
    try {
      if (!(await this.store.lease("autopilot", this.id, LEASE_MS))) return null;
      return await this.run();
    } catch (err) {
      this.logger.error({ err: (err as Error).message }, "google business: autopilot run failed");
      return null;
    } finally {
      this.running = false;
    }
  }

  async run(): Promise<AutopilotRunResult> {
    const started = this.now().getTime();
    const result: AutopilotRunResult = { listings: 0, replied: 0, skipped: 0, stoppedEarly: null };
    const noCredits = new Set<string>();
    let after: string | null = null;
    for (;;) {
      const page = await this.store.autopilotListings(after, PAGE);
      if (!page.length) break;
      after = page[page.length - 1]!.key;
      for (const item of page) {
        if (this.now().getTime() - started > RUN_LIMIT_MS) {
          result.stoppedEarly = "time_limit";
          return result;
        }
        if (noCredits.has(item.ndid)) continue;
        result.listings++;
        try {
          const location = await this.store.location(item.ndid, item.locationId);
          if (!location) continue;
          await this.service.syncLocationReviews(location, 2);
          const { reviews } = await this.store.reviews(item.ndid, item.locationId, "unreplied", 1, 50);
          const fresh = reviews.filter(
            (r) =>
              (STARS[r.starRating] ?? 0) >= item.settings.autoReplyMinStars &&
              this.now().getTime() - r.createTime.getTime() <= MAX_AGE_MS,
          );
          let done = 0;
          for (const review of fresh) {
            if (done >= MAX_REPLIES_PER_LISTING) break;
            const text = await this.ai.reviewReply({
              ndid: item.ndid,
              reviewId: review.reviewId,
              reviewerName: review.reviewerDisplayName,
              starRating: review.starRating,
              comment: review.comment,
              locationName: location.locationName,
              tone: item.settings.autoReplyTone,
              ...(item.settings.autoReplySignature ? { signature: item.settings.autoReplySignature } : {}),
            });
            try {
              await this.service.reply(location, review.reviewId, text, true);
              done++;
              result.replied++;
            } catch (err) {
              if (err instanceof ReviewAlreadyRepliedError) continue;
              throw err;
            }
            await this.sleep(PAUSE_BETWEEN_REPLIES_MS);
          }
        } catch (err) {
          if (GianAiClient.isBlocked(err)) {
            noCredits.add(item.ndid);
            result.skipped++;
            continue;
          }
          if (err instanceof AppError && err.code === "GOOGLE_RATE_LIMITED") {
            result.stoppedEarly = "rate_limited";
            this.logger.warn("google business: Google asked to slow down; autopilot stops until the next run");
            return result;
          }
          result.skipped++;
          this.logger.warn(
            { ndid: item.ndid, code: err instanceof AppError ? err.code : undefined, err: (err as Error).message },
            "google business: autopilot skipped a listing",
          );
        }
        await this.sleep(PAUSE_BETWEEN_LISTINGS_MS);
      }
    }
    if (result.replied) this.logger.info(result, "google business: autopilot run");
    return result;
  }
}
