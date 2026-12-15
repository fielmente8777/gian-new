import { Router } from "express";

import type { Logger } from "../../shared/logger/logger.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { BookingEnginePort } from "../booking-engine/index.js";
import type { HotelBookingConfig } from "./config/hotel-booking.config.js";
import { AgentController } from "./controllers/agent.controller.js";
import { EazotelBookingProvider } from "./providers/eazotel.provider.js";
import { HttpBookingEngine } from "./providers/http-booking-engine.js";
import { ChatbotLookRepository, type ChatbotLookSource } from "./repositories/chatbot-look.repository.js";
import { SessionRepository, type SessionStore } from "./repositories/session.repository.js";
import { AgentRoutes } from "./routes/agent.routes.js";
import { AgentChatService } from "./services/agent-chat.service.js";
import { AgentProfileService } from "./services/agent-profile.service.js";
import { LangChainAgentLlm, type AgentLlm } from "./services/agent-llm.js";
import { HotelBookingService } from "./services/hotel-booking.service.js";
import type { BookingProvider } from "./types/booking-provider.types.js";

export interface HotelBookingModuleDeps {
  config: HotelBookingConfig;
  /** OPENAI_API_KEY (openai config section); without it the chat answers AGENT_UNAVAILABLE */
  openAiKey: string | undefined;
  logger: Logger;
  /** the booking engine module's port: availability, quotes, bookings, payment checks */
  engine: BookingEnginePort;
  /** staff switch per client (client-services "chatbot") */
  chatbotEnabled: (ndid: string) => Promise<boolean>;
  overrides?: {
    store?: SessionStore;
    llm?: AgentLlm | null;
    provider?: BookingProvider;
    looks?: ChatbotLookSource;
    now?: () => Date;
  };
}

/**
 * The AI booking agent for the booking engine: a guest chats, the agent checks live rooms and
 * prices, collects details, shows a summary, books after the guest confirms, and opens the
 * payment. Every number and status comes from the booking engine (see README.md).
 */
export class HotelBookingModule implements AppModule {
  readonly name = "hotel-booking";
  readonly router: Router;
  private readonly store: SessionStore;

  constructor({ config, openAiKey, logger, engine, chatbotEnabled, overrides = {} }: HotelBookingModuleDeps) {
    const now = overrides.now ?? (() => new Date());
    this.store = overrides.store ?? new SessionRepository();
    // HOTEL_BOOKING_API_URL set: the booking engine's public HTTP API; otherwise in-process
    const api = config.HOTEL_BOOKING_API_URL;
    const source = api ? new HttpBookingEngine({ baseUrl: api }) : engine;
    logger.info({ mode: api ? "http" : "in-process", ...(api ? { api } : {}) }, "booking agent: booking engine connection");
    const provider = overrides.provider ?? new EazotelBookingProvider({ engine: source, now });
    const service = new HotelBookingService(provider, logger);
    const llm =
      overrides.llm !== undefined ? overrides.llm : openAiKey ? new LangChainAgentLlm({ apiKey: openAiKey, model: config.HOTEL_BOOKING_AGENT_MODEL }) : null;
    if (!llm) logger.warn("OPENAI_API_KEY not set: the booking engine's AI chat answers AGENT_UNAVAILABLE");
    const chats = new AgentChatService({ service, store: this.store, llm, config, logger, chatbotEnabled, now });
    this.router = Router();
    // the engine draws the chat like the hotel's website chatbot, and hides it when it can't answer
    const profiles = new AgentProfileService({
      source: overrides.looks ?? new ChatbotLookRepository(),
      agentReady: config.HOTEL_BOOKING_AGENT_ENABLED && llm !== null,
      chatbotEnabled,
      logger,
    });
    this.router.use(new AgentRoutes(new AgentController(chats, profiles)).router);
  }

  async init(): Promise<void> {
    if (this.store instanceof SessionRepository) await this.store.ensureIndexes();
  }
}
