import type { Logger } from "../../../shared/logger/logger.js";
import type { PoolAlertService } from "./pool-alert.service.js";

const EVERY_MS = 15 * 60_000;
const FIRST_RUN_MS = 3 * 60_000;

/**
 * Checks the OpenAI alerts every 15 minutes, apart from the 6-hourly cost sync: "out of credit"
 * comes from gian's failed calls, so it is known within minutes, with or without OpenAI's admin
 * key. PoolAlertService sends one message a day at most, a few per problem, and
 * holds a lock while sending, so two servers never send the same message twice.
 */
export class PoolAlertScheduler {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly alerts: Pick<PoolAlertService, "check">,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  start(): void {
    if (this.timer) return;
    const first = setTimeout(() => void this.tick(), FIRST_RUN_MS);
    first.unref();
    this.timer = setInterval(() => void this.tick(), EVERY_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One check; never two at once in this process, never throws. */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.alerts.check(this.now());
    } catch (err) {
      this.logger.error({ err }, "OpenAI alert check failed");
    } finally {
      this.running = false;
    }
  }
}
