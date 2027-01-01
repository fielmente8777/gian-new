import type { Router } from "express";

import type { Logger } from "../../shared/logger/logger.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { LiveChatController } from "./controllers/live-chat.controller.js";
import { LiveChatsRepository } from "./repositories/live-chats.repository.js";
import { LiveChatRoutes } from "./routes/live-chat.routes.js";
import { LiveChatDesk } from "./services/live-chat-desk.js";
import { LiveChatHistoryService } from "./services/live-chat-history.service.js";
import { LiveChatSaver } from "./services/live-chat-saver.js";
import { LiveChatService, type LiveChatHotels } from "./services/live-chat.service.js";
import { LiveChatStreams } from "./services/live-chat-streams.js";
import type { LiveChatStore } from "./types/history.types.js";

export interface LiveChatModuleDeps {
  logger: Logger;
  auth: AuthenticateMiddleware;
  hotels: LiveChatHotels;
  /** Tests replace the Mongo store and the timings. */
  overrides?: { ringMs?: number; saveEveryMs?: number; store?: LiveChatStore };
}

/**
 * "Speak to our executive" on a hotel's website chatbot: the property's dashboards ring, the
 * first Accept opens a live chat with the visitor. Owns: `live_chats`. See README.md.
 */
export class LiveChatModule implements AppModule {
  readonly name = "live-chat";
  readonly router: Router;
  private readonly streams: LiveChatStreams;
  private readonly store: LiveChatStore;
  private readonly saver: LiveChatSaver;
  private readonly saveEveryMs: number | undefined;

  constructor({ logger, auth, hotels, overrides = {} }: LiveChatModuleDeps) {
    this.saveEveryMs = overrides.saveEveryMs;
    this.store = overrides.store ?? new LiveChatsRepository();
    this.saver = new LiveChatSaver(this.store, logger);
    this.streams = new LiveChatStreams(logger);
    const desk = new LiveChatDesk((event, request) => {
      this.streams.send(event);
      this.saver.changed(request);
    }, overrides.ringMs);
    const history = new LiveChatHistoryService(this.store, desk);
    const controller = new LiveChatController(new LiveChatService(desk, hotels), this.streams, history);
    this.router = new LiveChatRoutes(controller, auth).router;
  }

  async init(): Promise<void> {
    if (this.store instanceof LiveChatsRepository) await this.store.ensureIndexes();
    this.saver.start(this.saveEveryMs);
  }

  stopping(): void {
    this.streams.closeAll();
  }

  shutdown(): Promise<void> {
    return this.saver.stop();
  }
}
