import type { Mailer } from "../../../integrations/mail/mailer.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { WelcomeEmailJob, WelcomeEmailStore, WelcomeRequestOutcome } from "../types/team.types.js";
import type { WelcomeEmailMessage } from "./welcome-email.mailer.js";

export interface WelcomeEmailQueueOptions {
  /** pause between two emails */
  gapMs: number;
  /**
   * send = this process sends through its mailer; hand_off = only queue it in the database,
   * and gian's cron (services/teamWelcome in gian) claims and sends it with gian's mailer.
   */
  mode?: "send" | "hand_off";
  /** the sign-in address, stored with each job (gian reads it from there) */
  link?: string;
  /** most emails waiting in this process; more are refused ("busy"), never held without a cap */
  maxWaiting?: number;
  /** a queued/sending email older than this is taken as lost (a restart) and may be asked for again */
  staleMs?: number;
  /** a sent email can be resent after this long */
  cooldownMs?: number;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Sends welcome emails one at a time with a pause between them (SERVER-SAFETY.md §1), so a
 * bulk add of 100 people is 100 calm sends, not a burst. Each email is claimed in the
 * database first (§2): a double click, a second server or a resend while one is waiting
 * never sends twice. The request returns at once; the email goes out in the background
 * (§4), and the console shows queued → sent / failed.
 *
 * Jobs live in memory: after a restart, waiting emails show "queued" until staleMs passes,
 * then staff (or the dashboard) can ask again. A restart never sends anything twice.
 */
export class WelcomeEmailQueue {
  private readonly waiting: WelcomeEmailJob[] = [];
  private running = false;
  private readonly maxWaiting: number;
  private readonly staleMs: number;
  private readonly cooldownMs: number;
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly store: WelcomeEmailStore,
    private readonly mailer: Mailer,
    private readonly message: WelcomeEmailMessage,
    private readonly logger: Logger,
    private readonly options: WelcomeEmailQueueOptions,
  ) {
    this.maxWaiting = options.maxWaiting ?? 500;
    this.staleMs = options.staleMs ?? 15 * 60_000;
    this.cooldownMs = options.cooldownMs ?? 2 * 60_000;
    this.now = options.now ?? (() => new Date());
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** How many emails wait in this process. */
  get size(): number {
    return this.waiting.length;
  }

  async request(job: Omit<WelcomeEmailJob, "token">, by: string | null, resend = false): Promise<WelcomeRequestOutcome> {
    if (this.options.mode !== "hand_off" && this.waiting.length >= this.maxWaiting) return "busy";
    const claim = await this.store.claim({ ...job, link: job.link ?? this.options.link }, by, {
      resend,
      now: this.now(),
      staleMs: this.staleMs,
      cooldownMs: this.cooldownMs,
    });
    if ("refused" in claim) return claim.refused;
    // gian sends it: the "queued" document is the hand-off
    if (this.options.mode === "hand_off") return "queued";
    this.waiting.push({ ...job, token: claim.token });
    this.kick();
    return "queued";
  }

  /** Resolves once everything waiting has been tried (tests, graceful shutdown). */
  async drain(): Promise<void> {
    while (this.running || this.waiting.length) await new Promise((resolve) => setTimeout(resolve, 5));
  }

  private kick(): void {
    if (this.running) return;
    this.running = true;
    // run() never throws (every failure is caught per email); `running` is always cleared
    void this.run().finally(() => {
      this.running = false;
      if (this.waiting.length) this.kick();
    });
  }

  /**
   * The pause comes after every send and before `running` is cleared, so emails asked for one
   * by one (a person clicking "Resend") are spaced exactly like a bulk add.
   */
  private async run(): Promise<void> {
    for (let job = this.waiting.shift(); job; job = this.waiting.shift()) {
      let sent = false;
      try {
        if (!(await this.store.start(job.userId, job.token, this.now()))) continue;
        sent = true;
        try {
          await this.mailer.send(this.message.build(job));
          await this.store.finish(job.userId, job.token, { ok: true }, this.now());
          if (!this.mailer.delivers) this.logger.warn({ to: job.email }, "welcome email only printed to the logs (no mail server)");
        } catch (err) {
          this.logger.warn({ err, userId: job.userId }, "team welcome email failed");
          const error = err instanceof Error ? err.message : "Could not send";
          await this.store.finish(job.userId, job.token, { ok: false, error }, this.now());
        }
      } catch (err) {
        this.logger.error({ err, userId: job.userId }, "team welcome email: could not update its state");
      }
      if (sent) await this.sleep(this.options.gapMs);
    }
  }
}
