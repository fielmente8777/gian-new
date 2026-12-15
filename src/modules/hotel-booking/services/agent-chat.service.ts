import { createHash, randomBytes, randomUUID } from "node:crypto";

import { AppError } from "../../../shared/errors/app-error.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { HotelBookingConfig } from "../config/hotel-booking.config.js";
import { StayDates } from "../domain/stay-dates.js";
import { AgentError, ProviderError } from "../errors/hotel-booking.errors.js";
import { buildBookingGraph } from "../graph/booking.graph.js";
import type { SessionStore, StoredSession } from "../repositories/session.repository.js";
import { createBookingTools } from "../tools/booking.tools.js";
import type { HotelInfo, InvoicePdf, Tenant } from "../types/booking-provider.types.js";
import { initialBookingState, type BookingState, type ChatAction, type ChatMessage } from "../types/booking-state.types.js";
import type { AgentLlm } from "./agent-llm.js";
import type { HotelBookingService } from "./hotel-booking.service.js";

/** A session lives this long after the guest's last message. */
const SESSION_TTL_MS = 24 * 60 * 60_000;
/** How long one message may hold its session (a stuck run frees it after this). */
const LOCK_MS = 90_000;
/** One whole answer: a few AI calls and booking calls. */
const TURN_TIMEOUT_MS = 75_000;
/** Chat history the AI model reads with each message. */
const HISTORY_FOR_MODEL = 10;

export interface ChatInput {
  ndid: string;
  hid: string;
  requestId: string;
  sessionToken?: string;
  message?: string;
  action?: ChatAction;
}

/** What the chat window may know: no tokens, no access secrets. */
export interface PublicBookingState {
  step: BookingState["step"];
  checkIn: string | null;
  checkOut: string | null;
  adults: number | null;
  children: number;
  bookingRef: string | null;
  bookingStatus: string | null;
  paymentStatus: string | null;
}

export interface ChatResult {
  /** keep it and send it with every message; only issued (and only shown) when a chat starts */
  sessionToken: string;
  reply: ChatMessage;
  state: PublicBookingState;
}

export interface HistoryResult {
  messages: ChatMessage[];
  state: PublicBookingState;
}

export interface AgentChatDeps {
  service: HotelBookingService;
  store: SessionStore;
  /** null when OPENAI_API_KEY is not set: the chat answers AGENT_UNAVAILABLE */
  llm: AgentLlm | null;
  config: HotelBookingConfig;
  logger: Logger;
  /** staff can switch a client's chatbots off (client-services "chatbot") */
  chatbotEnabled: (ndid: string) => Promise<boolean>;
  now?: () => Date;
}

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const validToken = (token: string | undefined): token is string => typeof token === "string" && /^[A-Za-z0-9_-]{32,64}$/.test(token);

const ACTION_TEXT: Record<ChatAction["type"], string> = {
  select_room: "I'd like this room",
  choose_payment: "This way of paying, please",
  confirm_booking: "Confirm booking",
  reject_booking: "Not yet, I'd like to change something",
  payment_submitted: "I've paid",
  payment_dismissed: "I closed the payment window",
  retry_payment: "Try payment again",
  new_search: "Start a new search",
};

/**
 * One guest message in, one reply out. Server safety (SERVER-SAFETY.md):
 *  - rule 2: a session runs one message at a time (atomic lock, freed after 90 s if stuck);
 *    a booking is made once per confirmation (idempotency key from the confirmation id);
 *  - rule 3: messages kept are capped (40), the AI reads the last 10, every call has a timeout;
 *  - rule 4: a whole answer is capped at 75 s, and each property has a daily message limit;
 *  - rule 6: a failure answers this guest only; nothing is thrown from timers.
 */
export class AgentChatService {
  private readonly now: () => Date;

  constructor(private readonly deps: AgentChatDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async chat(input: ChatInput): Promise<ChatResult> {
    const { config, store, logger } = this.deps;
    if (!config.HOTEL_BOOKING_AGENT_ENABLED) throw AgentError.off();
    const llm = this.deps.llm;
    if (!llm) throw AgentError.unavailable();
    const text = (input.message ?? "").trim();
    if (!text && !input.action) throw AgentError.noInput();
    if (!(await this.deps.chatbotEnabled(input.ndid))) throw AgentError.off();

    const tenant: Tenant = { ndid: input.ndid, hid: input.hid, requestId: input.requestId };
    const { token, session } = await this.openSession(input);
    const now = this.now();
    const claimed = await store.claim(session.id, input.ndid, input.hid, now, new Date(now.getTime() + LOCK_MS));
    if (!claimed) throw AgentError.busy();

    let saved = false;
    try {
      const day = now.toISOString().slice(0, 10);
      const allowed = await store.countTurn(`${input.ndid}|${input.hid}|${day}`, config.HOTEL_BOOKING_AGENT_DAILY_TURNS, new Date(now.getTime() + 2 * 86_400_000));
      if (!allowed) {
        logger.warn({ agent: "booking", hid: input.hid, requestId: input.requestId }, "[BOOKING AGENT] daily limit reached");
        throw AgentError.dailyLimit();
      }

      const hotel = await this.hotel(tenant);
      const result = await this.runGraph(llm, tenant, hotel, claimed, text, input.action ?? null);
      const guestMessage: ChatMessage = { role: "guest", text: text || ACTION_TEXT[input.action!.type], at: now.toISOString() };
      const reply: ChatMessage = { role: "agent", text: result.reply, ...(result.cards.length ? { cards: result.cards } : {}), at: this.now().toISOString() };
      await store.save(session.id, result.booking, [guestMessage, reply], this.now(), new Date(this.now().getTime() + SESSION_TTL_MS));
      saved = true;
      logger.info(
        { agent: "booking", requestId: input.requestId, hid: input.hid, step: result.booking.step, nodes: result.visited.join(" > "), ms: this.now().getTime() - now.getTime() },
        "[BOOKING AGENT] answered",
      );
      return { sessionToken: token, reply, state: AgentChatService.publicState(result.booking) };
    } finally {
      if (!saved) await store.release(session.id).catch(() => undefined);
    }
  }

  async history(ndid: string, hid: string, sessionToken: string | undefined): Promise<HistoryResult> {
    const session = validToken(sessionToken) ? await this.deps.store.find(hash(sessionToken)) : null;
    // another hotel's chat looks exactly like no chat
    if (!session || session.ndid !== ndid || session.hid !== hid) return { messages: [], state: AgentChatService.publicState(initialBookingState()) };
    return { messages: session.messages, state: AgentChatService.publicState(session.state) };
  }

  /**
   * The invoice of the booking made in this chat. Only this chat's own booking: its access token
   * stays on the server, so the browser asks with the chat's session token.
   */
  async invoice(ndid: string, hid: string, sessionToken: string | undefined, requestId: string): Promise<InvoicePdf> {
    const session = validToken(sessionToken) ? await this.deps.store.find(hash(sessionToken)) : null;
    const booking = session && session.ndid === ndid && session.hid === hid ? session.state.booking : undefined;
    if (!booking) throw AgentError.noInvoice();
    const get = this.deps.service.invoice({ ndid, hid, requestId }, booking.bookingRef, booking.accessToken);
    if (!get) throw AgentError.noInvoice();
    try {
      return await get;
    } catch (err) {
      if (err instanceof ProviderError && err.retryable) throw AgentError.unavailable();
      throw AgentError.noInvoice();
    }
  }

  private async openSession(input: ChatInput): Promise<{ token: string; session: StoredSession }> {
    if (validToken(input.sessionToken)) {
      const found = await this.deps.store.find(hash(input.sessionToken));
      if (found && found.ndid === input.ndid && found.hid === input.hid) return { token: input.sessionToken, session: found };
    }
    // a new chat (or a token from another hotel, which never opens that hotel's chat)
    const token = randomBytes(32).toString("base64url");
    const now = this.now();
    const session: StoredSession = {
      id: hash(token),
      ndid: input.ndid,
      hid: input.hid,
      state: initialBookingState(),
      messages: [],
      lockedUntil: null,
      createdAt: now,
      updatedAt: now,
      expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    };
    await this.deps.store.create(session);
    return { token, session };
  }

  private async hotel(tenant: Tenant): Promise<HotelInfo> {
    try {
      return await this.deps.service.hotel(tenant);
    } catch (err) {
      if (err instanceof ProviderError && err.code === "PROPERTY_NOT_FOUND") throw new AppError(404, "PROPERTY_NOT_FOUND", err.message);
      throw AgentError.unavailable();
    }
  }

  private async runGraph(llm: AgentLlm, tenant: Tenant, hotel: HotelInfo, session: StoredSession, message: string, action: ChatAction | null) {
    let current: BookingState = session.state;
    const tools = createBookingTools(this.deps.service, { tenant, hotel, state: () => current });
    const engineUrl = this.deps.config.HOTEL_BOOKING_ENGINE_URL.replace(/\/+$/, "");
    const graph = buildBookingGraph({
      tools,
      llm,
      hotel,
      tenant,
      capabilities: this.deps.service.capabilities,
      today: StayDates.today(hotel.timezone, this.now()),
      now: this.now,
      logger: this.deps.logger,
      newId: () => randomUUID(),
      // the same confirmation in the same chat always books with the same key
      idempotencyKey: (confirmationId) => `agent-${hash(`${session.id}:${confirmationId}`).slice(0, 40)}`,
      engineLink: (path) => `${engineUrl}${path}?id=${encodeURIComponent(tenant.ndid)}&hid=${encodeURIComponent(tenant.hid)}`,
      track: (state) => {
        current = state;
      },
    });
    const history = session.messages.slice(-HISTORY_FOR_MODEL).map((m) => ({ role: m.role, text: m.text }));
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(AgentError.unavailable()), TURN_TIMEOUT_MS);
    });
    try {
      return await Promise.race([graph.invoke({ message, action, history, booking: session.state }, { recursionLimit: 60 }), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  static publicState(b: BookingState): PublicBookingState {
    return {
      step: b.step,
      checkIn: b.checkIn ?? null,
      checkOut: b.checkOut ?? null,
      adults: b.adults ?? null,
      children: b.children ?? 0,
      bookingRef: b.booking?.bookingRef ?? null,
      bookingStatus: b.booking?.status ?? null,
      paymentStatus: b.paymentStatus ?? null,
    };
  }
}
