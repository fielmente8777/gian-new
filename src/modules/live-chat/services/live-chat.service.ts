import type { AuthContext } from "../../auth/index.js";
import { LiveChatError } from "../errors/live-chat.errors.js";
import type { ChatMessage, ChatSide, LiveChatRequest, Visitor } from "../types/live-chat.types.js";
import type { LiveChatDesk } from "./live-chat-desk.js";

export interface LiveChatHotels {
  /** staff switch per client (client-services "chatbot") */
  chatbotEnabled(ndid: string): Promise<boolean>;
  /** the property belongs to this account */
  hasProperty(ndid: string, hid: string): Promise<boolean>;
}

/** Who may ring, accept and read which chat, and what each side sees. */
export class LiveChatService {
  constructor(
    private readonly desk: LiveChatDesk,
    private readonly hotels: LiveChatHotels,
  ) {}

  // ---- the visitor (public) ----

  async ask(input: { ndid: string; hid: string; sessionId: string; visitor: Visitor }) {
    if (!(await this.hotels.hasProperty(input.ndid, input.hid))) throw LiveChatError.propertyNotFound();
    if (!(await this.hotels.chatbotEnabled(input.ndid))) throw LiveChatError.off();
    const request = this.desk.ask(input);
    if (!request) throw LiveChatError.busy();
    // the key opens the chat once someone accepts; only this answer has it
    return { ...LiveChatService.status(request), visitorKey: request.visitorKey };
  }

  statusOf(id: string) {
    const request = this.desk.get(id);
    if (!request) throw LiveChatError.requestNotFound();
    return LiveChatService.status(request);
  }

  readAsVisitor(id: string, key: string, after: number) {
    return LiveChatService.chat(this.visitorChat(id, key), after);
  }

  sayAsVisitor(id: string, key: string, text: string, clientId: string): ChatMessage {
    return this.say(this.visitorChat(id, key), "visitor", text, clientId);
  }

  leave(id: string, key: string): void {
    if (!this.desk.leave(id, key)) throw LiveChatError.chatNotFound();
  }

  // ---- the hotel's team (signed in) ----

  ringing(auth: AuthContext) {
    return this.desk
      .ringing(auth.ndid)
      .filter((r) => auth.canOpenProperty(r.hid))
      .map((r) => ({ requestId: r.id, hid: r.hid, visitor: r.visitor, msLeft: this.desk.msLeft(r) }));
  }

  accept(auth: AuthContext, id: string) {
    const request = this.desk.get(id);
    if (!request || request.ndid !== auth.ndid || !auth.canOpenProperty(request.hid)) {
      throw LiveChatError.requestNotFound();
    }
    const result = this.desk.accept(request, LiveChatService.person(auth), auth.actor?.email ?? auth.email);
    if (result === "taken") throw LiveChatError.taken();
    if (result === "missed") throw LiveChatError.missed();
    return this.forTeam(result);
  }

  openChats(auth: AuthContext) {
    return this.desk.openChats(auth.ndid, LiveChatService.person(auth)).map((r) => this.forTeam(r));
  }

  readAsTeam(auth: AuthContext, id: string) {
    return this.forTeam(this.teamChat(auth, id));
  }

  sayAsTeam(auth: AuthContext, id: string, text: string, clientId: string): ChatMessage {
    return this.say(this.teamChat(auth, id), "executive", text, clientId);
  }

  endAsTeam(auth: AuthContext, id: string) {
    const request = this.teamChat(auth, id);
    this.desk.end(request, "executive");
    return this.forTeam(request);
  }

  private visitorChat(id: string, key: string): LiveChatRequest {
    const request = this.desk.forVisitor(id, key);
    if (!request) throw LiveChatError.chatNotFound();
    return request;
  }

  private teamChat(auth: AuthContext, id: string): LiveChatRequest {
    const request = this.desk.forExecutive(id, auth.ndid, LiveChatService.person(auth));
    if (!request) throw LiveChatError.chatNotFound();
    return request;
  }

  private say(request: LiveChatRequest, from: ChatSide, text: string, clientId: string): ChatMessage {
    const message = this.desk.say(request, from, text, clientId);
    if (!message) throw LiveChatError.ended();
    return message;
  }

  /** Eazotel staff inside a client's account answer as themselves, not as the owner. */
  private static person(auth: AuthContext): string {
    return auth.actor?.sub ?? auth.userId;
  }

  /** what the widget may see while it rings: never who accepted */
  private static status(request: LiveChatRequest) {
    return { requestId: request.id, status: request.status, expiresAt: request.expiresAt };
  }

  private static chat(request: LiveChatRequest, after = 0) {
    return {
      requestId: request.id,
      messages: request.messages.filter((m) => m.seq > after),
      ended: Boolean(request.endedAt),
      ...(request.endedBy ? { endedBy: request.endedBy } : {}),
    };
  }

  private forTeam(request: LiveChatRequest) {
    return {
      ...LiveChatService.chat(request),
      hid: request.hid,
      visitor: request.visitor,
      visitorAway: this.desk.isVisitorAway(request),
    };
  }
}
