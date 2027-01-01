import { BaseRoutes } from "../../../shared/http/base-routes.js";
import { RateLimiter } from "../../../shared/middlewares/rate-limit.middleware.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { LiveChatController } from "../controllers/live-chat.controller.js";
import { AskDto, HistoryQueryDto, RequestIdDto, TeamMessageDto, VisitorKeyDto, VisitorMessageDto, VisitorReadDto } from "../dtos/live-chat.dto.js";

const MINUTE = 60_000;
const NO_CHAT = { 404: "CHAT_NOT_FOUND" };
const SAY = { 404: "CHAT_NOT_FOUND", 410: "CHAT_ENDED" };

/** "Speak to our executive" on the website chatbot, answered from the dashboard. */
export class LiveChatRoutes extends BaseRoutes {
  constructor(c: LiveChatController, auth: AuthenticateMiddleware) {
    super("/", { tag: "Live chat" });
    const params = RequestIdDto;

    // ---- public: the chatbot widget (no sign-in, any website), limited per visitor address ----
    const askLimit = RateLimiter.create({ windowMs: MINUTE, limit: 5 });
    const pollLimit = RateLimiter.create({ windowMs: MINUTE, limit: 60 });
    // the widget reads every 3 s; leaves room for several visitors behind one address
    const readLimit = RateLimiter.create({ windowMs: MINUTE, limit: 120 });
    const sendLimit = RateLimiter.create({ windowMs: MINUTE, limit: 30 });

    this.post(
      "/public/live-chat",
      {
        summary: "Ask for a person: rings the hotel's dashboards for 15 s",
        description: "Poll the request until its status is accepted or missed. visitorKey opens the chat after Accept.",
        body: AskDto,
        errors: { 403: "LIVE_CHAT_OFF", 404: "PROPERTY_NOT_FOUND", 429: "LIVE_CHAT_BUSY" },
      },
      askLimit,
      c.ask,
    );
    this.get(
      "/public/live-chat/:id",
      { summary: "Has someone accepted?", params, errors: { 404: "REQUEST_NOT_FOUND" } },
      pollLimit,
      c.status,
    );
    this.post(
      "/public/live-chat/:id/messages/read",
      { summary: "The messages after `after` (a POST keeps the key out of urls and logs)", params, body: VisitorReadDto, errors: NO_CHAT },
      readLimit,
      c.visitorRead,
    );
    this.post(
      "/public/live-chat/:id/messages",
      { summary: "The visitor writes", params, body: VisitorMessageDto, errors: SAY },
      sendLimit,
      c.visitorSay,
    );
    this.post(
      "/public/live-chat/:id/leave",
      { summary: "The visitor stops waiting, or ends the chat", params, body: VisitorKeyDto, errors: NO_CHAT },
      sendLimit,
      c.visitorLeave,
    );

    // ---- the dashboard ----
    const signedIn = auth.require();
    const writeLimit = RateLimiter.create({ windowMs: MINUTE, limit: 120 });

    this.get(
      "/live-chat/stream",
      {
        summary: "Live updates (server-sent events): ring, closed, chat",
        description:
          "Each event's data is { hid, requestId }; read the rest with the other endpoints. Only properties the user " +
          "can open. Closes after 10 minutes: connect again with a fresh token.",
        envelope: false,
        response: { description: "text/event-stream" },
        errors: { 503: "TOO_MANY_STREAMS" },
      },
      signedIn,
      c.stream,
    );
    this.get("/live-chat/ringing", { summary: "Visitors waiting now, at the properties the user can open" }, signedIn, c.ringing);
    this.get("/live-chat/chats", { summary: "The chats this user has open" }, signedIn, c.openChats);
    this.get(
      "/live-chat/history",
      {
        summary: "Saved chats and missed requests of one property, newest first",
        description: "Kept 180 days. `next` is null on the last page.",
        query: HistoryQueryDto,
        errors: { 404: "PROPERTY_NOT_FOUND" },
      },
      signedIn,
      c.history,
    );
    this.get(
      "/live-chat/history/:id",
      { summary: "One saved chat with its messages", params, errors: NO_CHAT },
      signedIn,
      c.historyChat,
    );
    this.get("/live-chat/:id", { summary: "One chat this user accepted", params, errors: NO_CHAT }, signedIn, c.teamRead);
    this.post(
      "/live-chat/:id/accept",
      {
        summary: "Take the visitor; the first Accept wins",
        params,
        errors: { 404: "REQUEST_NOT_FOUND", 409: "REQUEST_TAKEN", 410: "REQUEST_MISSED" },
      },
      writeLimit,
      signedIn,
      c.accept,
    );
    this.post("/live-chat/:id/reply", { summary: "Write to the visitor", params, body: TeamMessageDto, errors: SAY }, writeLimit, signedIn, c.teamSay);
    this.post("/live-chat/:id/end", { summary: "End the chat", params, errors: NO_CHAT }, writeLimit, signedIn, c.teamEnd);
  }
}
