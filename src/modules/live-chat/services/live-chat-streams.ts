import type { Response } from "express";

import type { Logger } from "../../../shared/logger/logger.js";
import type { AuthContext } from "../../auth/index.js";
import type { LiveChatEvent } from "../types/live-chat.types.js";

// memory caps (SERVER-SAFETY rule 3): open dashboards in all, and per account
export const MAX_STREAMS = 5000;
export const MAX_STREAMS_PER_ACCOUNT = 100;
/** proxies cut a silent connection after about a minute */
const HEARTBEAT_MS = 25_000;
/** then the dashboard connects again, with a fresh token: a removed user stops hearing soon */
const MAX_AGE_MS = 10 * 60_000;
/** a client that stopped reading is dropped instead of filling memory */
const MAX_UNSENT_BYTES = 64 * 1024;

interface Stream {
  auth: AuthContext;
  res: Response;
  openedAt: number;
}

/**
 * The open dashboards (server-sent events). Each one hears only about its own account, and only
 * the properties its user can open.
 */
export class LiveChatStreams {
  private readonly streams = new Set<Stream>();
  private timer?: NodeJS.Timeout;

  constructor(private readonly logger: Logger) {}

  /** Keeps the response open as a stream; false when there are too many already. */
  open(auth: AuthContext, res: Response): boolean {
    const mine = [...this.streams].filter((s) => s.auth.ndid === auth.ndid).length;
    if (mine >= MAX_STREAMS_PER_ACCOUNT || this.streams.size >= MAX_STREAMS) return false;

    const stream: Stream = { auth, res, openedAt: Date.now() };
    res.on("close", () => this.drop(stream));
    res.on("error", () => this.drop(stream));
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      // the connection has no use after the stream: closing it lets the server stop quickly
      Connection: "close",
      // nginx would hold the events back
      "X-Accel-Buffering": "no",
    });
    this.streams.add(stream);
    this.write(stream, ": connected\n\n");
    this.timer ??= setInterval(() => this.beat(), HEARTBEAT_MS).unref();
    return true;
  }

  send({ name, ndid, hid, requestId }: LiveChatEvent): void {
    for (const stream of this.streams) {
      if (stream.auth.ndid !== ndid || !stream.auth.canOpenProperty(hid)) continue;
      this.write(stream, `event: ${name}\ndata: ${JSON.stringify({ hid, requestId })}\n\n`);
    }
  }

  closeAll(): void {
    for (const stream of [...this.streams]) {
      this.drop(stream);
      stream.res.end();
    }
  }

  private beat(): void {
    for (const stream of [...this.streams]) {
      if (Date.now() - stream.openedAt >= MAX_AGE_MS) stream.res.end();
      else this.write(stream, ": ping\n\n");
    }
  }

  /** runs from timers too: one bad connection must never throw or stop the others (rule 6) */
  private write(stream: Stream, chunk: string): void {
    try {
      if (stream.res.writableLength > MAX_UNSENT_BYTES) stream.res.destroy();
      else stream.res.write(chunk);
    } catch (err) {
      this.logger.warn({ err }, "live chat: stream write failed");
      this.drop(stream);
    }
  }

  private drop(stream: Stream): void {
    this.streams.delete(stream);
    if (this.streams.size === 0) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }
}
