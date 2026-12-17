import { TooManyRequestsError } from "../../../shared/errors/http-errors.js";

const TTL_MS = 10 * 60_000;
const MAX_ENTRIES = 500;
/** calls to Google at the same time, for the whole server (Google allows 10 per property) */
const MAX_RUNNING = 8;
const MAX_WAITING = 100;

/**
 * Keeps Google's answers for 10 minutes and shares one call between everyone who asks for the
 * same report at once: a dashboard page opens several widgets that all need the same numbers.
 * Only a few calls run at a time; the rest wait their turn, and past the limit get a 429.
 */
export class ReportCache {
  private readonly entries = new Map<string, { value: Promise<unknown>; expiresAt: number }>();
  private readonly waiting: (() => void)[] = [];
  private running = 0;

  constructor(private readonly ttlMs = TTL_MS) {}

  get<T>(key: readonly string[], load: () => Promise<T>): Promise<T> {
    const id = JSON.stringify(key);
    const hit = this.entries.get(id);
    if (hit && hit.expiresAt > Date.now()) return hit.value as Promise<T>;

    const value = this.run(load);
    // delete first, so a renewed entry moves to the end (the oldest is dropped first)
    this.entries.delete(id);
    if (this.entries.size >= MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    const entry = { value, expiresAt: Date.now() + this.ttlMs };
    this.entries.set(id, entry);
    // a failure is never kept
    value.catch(() => {
      if (this.entries.get(id) === entry) this.entries.delete(id);
    });
    return value;
  }

  private async run<T>(load: () => Promise<T>): Promise<T> {
    if (this.running >= MAX_RUNNING) {
      if (this.waiting.length >= MAX_WAITING) throw new TooManyRequestsError();
      // whoever finishes hands its place over, so `running` doesn't change
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.running++;
    }
    try {
      return await load();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }
}
