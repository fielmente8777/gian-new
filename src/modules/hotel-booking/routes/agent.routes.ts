import { BaseRoutes } from "../../../shared/http/base-routes.js";
import { RateLimiter } from "../../../shared/middlewares/rate-limit.middleware.js";
import type { AgentController } from "../controllers/agent.controller.js";
import { AgentQueryDto, ChatBodyDto } from "../dtos/agent.dto.js";

/**
 * /api/v1/public/booking-agent/*: the AI booking chat on the booking engine. Public (no staff
 * sign-in, open CORS like the rest of /public). Every message is paid AI work, so it is limited
 * per visitor address, and per property per day in the service.
 */
export class AgentRoutes extends BaseRoutes {
  constructor(c: AgentController) {
    super("/public/booking-agent", { tag: "Booking engine AI chat (public)" });
    const chat = RateLimiter.create({ windowMs: 60_000, limit: 20 });
    const history = RateLimiter.create({ windowMs: 60_000, limit: 30 });
    const profile = RateLimiter.create({ windowMs: 60_000, limit: 60 });
    const invoice = RateLimiter.create({ windowMs: 10 * 60_000, limit: 30 });

    this.post(
      "/chat",
      {
        summary: "Send the guest's message (or a button) and get the assistant's reply",
        description:
          "Leave out sessionToken to start a chat; the answer carries the token to send with every later message. " +
          "Bookings are made only after the guest confirms a summary in a later message.",
        query: AgentQueryDto,
        body: ChatBodyDto,
        errors: {
          403: "AGENT_OFF",
          404: "PROPERTY_NOT_FOUND",
          409: "AGENT_BUSY",
          422: "EMPTY_MESSAGE",
          429: "AGENT_DAILY_LIMIT",
          503: "AGENT_UNAVAILABLE",
        },
      },
      chat,
      c.chat,
    );
    this.get(
      "/profile",
      {
        summary: "The hotel's chatbot look (name, photo, colours, welcome text) and whether the chat is on",
        description:
          "From the website chatbot the hotel set up in the dashboard. `available: false` means the chat button should not show. " +
          "Colours are checked and a text colour that can't be read on its background is replaced.",
        query: AgentQueryDto,
      },
      profile,
      c.profile,
    );
    this.get(
      "/session",
      {
        summary: "The chat so far (to show it again after a reload)",
        query: AgentQueryDto,
        headers: [{ name: "X-Agent-Session", description: "the chat's sessionToken", required: false }],
      },
      history,
      c.history,
    );
    this.get(
      "/invoice",
      {
        summary: "The PDF invoice of the booking made in this chat",
        description: "Only for a booking paid online; pay-at-hotel bookings get their invoice from the hotel.",
        query: AgentQueryDto,
        headers: [{ name: "X-Agent-Session", description: "the chat's sessionToken", required: true }],
        envelope: false,
        response: { description: "application/pdf" },
        errors: { 404: "INVOICE_NOT_FOUND", 503: "AGENT_UNAVAILABLE" },
      },
      invoice,
      c.invoice,
    );
  }
}
