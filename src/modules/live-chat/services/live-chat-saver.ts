import type { Logger } from "../../../shared/logger/logger.js";
import type { ChatRecord, LiveChatStore } from "../types/history.types.js";
import type { LiveChatRequest } from "../types/live-chat.types.js";

export const SAVE_EVERY_MS = 5_000;
export const SAVE_BATCH = 100;
/** chats waiting to be saved while MongoDB is down; past this the oldest are given up */
export const MAX_WAITING = 2000;

/**
 * Saves chats behind the conversation: changes are collected and written together every few
 * seconds, so a message never waits for the database and a busy chat is one write, not one per
 * message. A failed write is tried again on the next round.
 */
export class LiveChatSaver {
  private readonly waiting = new Map<string, LiveChatRequest>();
  private timer?: NodeJS.Timeout;
  private saving: Promise<void> | null = null;

  constructor(
    private readonly store: LiveChatStore,
    private readonly logger: Logger,
    private readonly maxWaiting = MAX_WAITING,
  ) {}

  start(everyMs = SAVE_EVERY_MS): void {
    this.timer ??= setInterval(() => void this.flush(), everyMs).unref();
  }

  /** Something changed in this request. One that still rings is saved once it is accepted or missed. */
  changed(request: LiveChatRequest): void {
    if (request.status === "ringing") return;
    this.waiting.set(request.id, request);
    if (this.waiting.size <= this.maxWaiting) return;
    const oldest = this.waiting.keys().next().value;
    if (oldest !== undefined) this.waiting.delete(oldest);
    this.logger.error({ requestId: oldest }, "live chat not saved: too many are waiting for the database");
  }

  /** Writes what is waiting. One run at a time, so an older copy can never overwrite a newer one. Never throws. */
  flush(): Promise<void> {
    this.saving ??= this.write().finally(() => {
      this.saving = null;
    });
    return this.saving;
  }

  /** The server stops: the last changes are written. */
  async stop(): Promise<void> {
    clearInterval(this.timer);
    await this.saving;
    await this.flush();
  }

  private async write(): Promise<void> {
    while (this.waiting.size) {
      const batch = [...this.waiting.values()].slice(0, SAVE_BATCH);
      for (const request of batch) this.waiting.delete(request.id);
      try {
        await this.store.save(batch.map(LiveChatSaver.record));
      } catch (err) {
        // back in the queue; a newer change is the same object
        for (const request of batch) this.changed(request);
        this.logger.error({ err, chats: batch.length }, "live chats could not be saved, trying again");
        return;
      }
    }
  }

  private static record(this: void, r: LiveChatRequest): ChatRecord {
    return {
      id: r.id,
      ndid: r.ndid,
      hid: r.hid,
      status: r.status === "accepted" ? "accepted" : "missed",
      visitor: { ...r.visitor },
      acceptedBy: r.acceptedByEmail ?? null,
      messages: r.messages.map(({ seq, from, text, at }) => ({ seq, from, text, at: new Date(at) })),
      createdAt: new Date(r.createdAt),
      lastActivityAt: new Date(r.lastActivityAt),
      endedAt: r.endedAt === undefined ? null : new Date(r.endedAt),
      endedBy: r.endedBy ?? null,
    };
  }
}
