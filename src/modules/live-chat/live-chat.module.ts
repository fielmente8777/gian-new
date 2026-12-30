import type { Router } from "express";

import type { Logger } from "../../shared/logger/logger.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { LiveChatController } from "./controllers/live-chat.controller.js";
import { LiveChatRoutes } from "./routes/live-chat.routes.js";
import { LiveChatDesk } from "./services/live-chat-desk.js";
import { LiveChatService, type LiveChatHotels } from "./services/live-chat.service.js";
import { LiveChatStreams } from "./services/live-chat-streams.js";

export interface LiveChatModuleDeps {
  logger: Logger;
  auth: AuthenticateMiddleware;
  hotels: LiveChatHotels;
  overrides?: { ringMs?: number };
}

/**
 * "Speak to our executive" on a hotel's website chatbot: the property's dashboards ring, the
 * first Accept opens a live chat with the visitor. Owns no collection. See README.md.
 */
export class LiveChatModule implements AppModule {
  readonly name = "live-chat";
  readonly router: Router;
  private readonly streams: LiveChatStreams;

  constructor({ logger, auth, hotels, overrides = {} }: LiveChatModuleDeps) {
    this.streams = new LiveChatStreams(logger);
    const desk = new LiveChatDesk((event) => this.streams.send(event), overrides.ringMs);
    this.router = new LiveChatRoutes(new LiveChatController(new LiveChatService(desk, hotels), this.streams), auth).router;
  }

  stopping(): void {
    this.streams.closeAll();
  }
}
