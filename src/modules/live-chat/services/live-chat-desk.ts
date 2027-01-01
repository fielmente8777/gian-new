import { randomUUID } from "node:crypto";

import type { ChatMessage, ChatSide, EndedBy, LiveChatEvent, LiveChatEventName, LiveChatRequest, Visitor } from "../types/live-chat.types.js";

export const RING_MS = 15_000;
/** how long a finished request can still be read by the widget's poll */
const KEEP_MS = 5 * 60_000;
// memory caps (SERVER-SAFETY rule 3): requests held in all, and ringing per property
export const MAX_REQUESTS = 2000;
export const MAX_RINGING_PER_PROPERTY = 20;
// a live chat keeps its newest messages up to these limits
export const MAX_MESSAGE_LENGTH = 1000;
export const MAX_CHAT_MESSAGES = 200;
export const MAX_CHAT_CHARS = 50_000;
/** a chat nobody writes in for this long is over */
export const CHAT_IDLE_MS = 30 * 60_000;
/**
 * The widget reads the chat every 3 s. Silent for this long: the visitor has probably left.
 * (Browsers slow a background tab to about one read a minute.)
 */
export const VISITOR_AWAY_MS = 2 * 60_000;

/**
 * Requests to speak to a person, and the chats after Accept. A request rings for RING_MS; the
 * first Accept takes it. Open chats live in this process's memory: one gian-new instance, and a
 * restart ends them. (LiveChatSaver keeps a copy in MongoDB to read later.)
 */
export class LiveChatDesk {
  private readonly requests = new Map<string, LiveChatRequest>();

  constructor(
    private readonly emit: (event: LiveChatEvent, request: LiveChatRequest) => void,
    private readonly ringMs = RING_MS,
    private readonly now: () => number = Date.now,
  ) {}

  /** Rings the property. A visitor already ringing gets the same request back; null when it is full. */
  ask(input: { ndid: string; hid: string; sessionId: string; visitor: Visitor }): LiveChatRequest | null {
    this.sweep();
    const here = [...this.requests.values()].filter(
      (r) => r.status === "ringing" && r.ndid === input.ndid && r.hid === input.hid,
    );
    const mine = here.find((r) => r.sessionId === input.sessionId);
    if (mine) return mine;
    if (here.length >= MAX_RINGING_PER_PROPERTY || this.requests.size >= MAX_REQUESTS) return null;

    const createdAt = this.now();
    const request: LiveChatRequest = {
      id: randomUUID(),
      ...input,
      status: "ringing",
      createdAt,
      expiresAt: createdAt + this.ringMs,
      visitorKey: randomUUID(),
      messages: [],
      lastSeq: 0,
      lastActivityAt: createdAt,
      visitorSeenAt: createdAt,
    };
    this.requests.set(request.id, request);
    setTimeout(() => this.close(request, "missed"), this.ringMs).unref();
    this.tell("ring", request);
    return request;
  }

  get(id: string): LiveChatRequest | undefined {
    const request = this.requests.get(id);
    if (request) this.endIfIdle(request);
    return request;
  }

  /** What is ringing in this account now, oldest first. */
  ringing(ndid: string): LiveChatRequest[] {
    return [...this.requests.values()].filter((r) => r.status === "ringing" && r.ndid === ndid);
  }

  /** How long a ringing request still rings. */
  msLeft(request: LiveChatRequest): number {
    return Math.max(0, request.expiresAt - this.now());
  }

  /** The first Accept wins. The same person again gets their chat (the first answer was lost). */
  accept(request: LiveChatRequest, by: string, email?: string): LiveChatRequest | "taken" | "missed" {
    if (request.status === "accepted") return request.acceptedBy === by ? request : "taken";
    if (request.status === "missed") return "missed";
    request.acceptedBy = by;
    if (email) request.acceptedByEmail = email;
    request.lastActivityAt = request.visitorSeenAt = this.now();
    this.close(request, "accepted");
    return request;
  }

  /** The visitor's own chat, or undefined when the key is wrong or no one accepted. */
  forVisitor(id: string, visitorKey: string): LiveChatRequest | undefined {
    const request = this.get(id);
    if (request?.status !== "accepted" || request.visitorKey !== visitorKey) return undefined;
    request.visitorSeenAt = this.now();
    return request;
  }

  /** A chat this person accepted (never a colleague's or another account's). */
  forExecutive(id: string, ndid: string, by: string): LiveChatRequest | undefined {
    const request = this.get(id);
    return request?.status === "accepted" && request.ndid === ndid && request.acceptedBy === by ? request : undefined;
  }

  /** The chats this person has open, oldest first (the dashboard was reloaded). */
  openChats(ndid: string, by: string): LiveChatRequest[] {
    return [...this.requests.keys()]
      .map((id) => this.forExecutive(id, ndid, by))
      .filter((r): r is LiveChatRequest => r !== undefined && !r.endedAt);
  }

  /** Adds a message; null when the chat is over. A repeated clientId returns the first one. */
  say(request: LiveChatRequest, from: ChatSide, text: string, clientId: string): ChatMessage | null {
    const sent = request.messages.find((m) => m.from === from && m.clientId === clientId);
    if (sent) return sent;
    this.endIfIdle(request);
    if (request.endedAt) return null;

    const message: ChatMessage = { seq: ++request.lastSeq, from, text, at: this.now(), clientId };
    request.messages.push(message);
    request.lastActivityAt = message.at;
    let chars = request.messages.reduce((sum, m) => sum + m.text.length, 0);
    while (request.messages.length > MAX_CHAT_MESSAGES || chars > MAX_CHAT_CHARS) {
      chars -= request.messages.shift()?.text.length ?? 0;
    }
    this.tell("chat", request);
    return message;
  }

  end(request: LiveChatRequest, by: EndedBy): void {
    if (request.endedAt) return;
    request.endedAt = this.now();
    request.endedBy = by;
    this.tell("chat", request);
  }

  /** The visitor stops: a ringing request is closed, an accepted chat ends. False: wrong key, or gone. */
  leave(id: string, visitorKey: string): boolean {
    const request = this.get(id);
    if (!request || request.visitorKey !== visitorKey) return false;
    if (request.status === "ringing") this.close(request, "missed");
    else if (request.status === "accepted") this.end(request, "visitor");
    return true;
  }

  /** True when an open chat's visitor has not been heard from for a while. */
  isVisitorAway(request: LiveChatRequest): boolean {
    return !request.endedAt && this.now() - request.visitorSeenAt >= VISITOR_AWAY_MS;
  }

  private close(request: LiveChatRequest, status: "accepted" | "missed"): void {
    if (request.status !== "ringing") return;
    request.status = status;
    this.tell("closed", request);
  }

  private endIfIdle(request: LiveChatRequest): void {
    if (request.status !== "accepted" || request.endedAt) return;
    if (this.now() - request.lastActivityAt >= CHAT_IDLE_MS) this.end(request, "idle");
  }

  private tell(name: LiveChatEventName, request: LiveChatRequest): void {
    const { ndid, hid, id } = request;
    this.emit({ name, ndid, hid, requestId: id }, request);
  }

  /** forget requests nobody will read again: missed ones, and chats that ended */
  private sweep(): void {
    const cutoff = this.now() - KEEP_MS;
    for (const [id, request] of this.requests) {
      this.endIfIdle(request);
      const doneAt = request.status === "missed" ? request.createdAt : request.endedAt;
      if (doneAt !== undefined && doneAt < cutoff) this.requests.delete(id);
    }
  }
}
