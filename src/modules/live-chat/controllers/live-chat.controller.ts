import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { AskBody, HistoryQueryBody } from "../dtos/live-chat.dto.js";
import { LiveChatError } from "../errors/live-chat.errors.js";
import type { LiveChatHistoryService } from "../services/live-chat-history.service.js";
import type { LiveChatStreams } from "../services/live-chat-streams.js";
import type { LiveChatService } from "../services/live-chat.service.js";

type Keyed = { visitorKey: string };
type Message = { text: string; clientId: string };

/** /api/v1/public/live-chat (the website widget) and /api/v1/live-chat (the dashboard). HTTP only. */
export class LiveChatController extends BaseController {
  constructor(
    private readonly chats: LiveChatService,
    private readonly streams: LiveChatStreams,
    private readonly saved: LiveChatHistoryService,
  ) {
    super();
  }

  // the visitor
  async ask(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.chats.ask(req.body as AskBody));
  }

  status(req: Request, res: Response): void {
    res.set("Cache-Control", "no-store");
    this.ok(res, this.chats.statusOf(LiveChatController.id(req)));
  }

  visitorRead(req: Request, res: Response): void {
    const { visitorKey, after } = req.body as Keyed & { after: number };
    this.ok(res, this.chats.readAsVisitor(LiveChatController.id(req), visitorKey, after));
  }

  visitorSay(req: Request, res: Response): void {
    const { visitorKey, text, clientId } = req.body as Keyed & Message;
    this.ok(res, this.chats.sayAsVisitor(LiveChatController.id(req), visitorKey, text, clientId));
  }

  visitorLeave(req: Request, res: Response): void {
    this.chats.leave(LiveChatController.id(req), (req.body as Keyed).visitorKey);
    this.ok(res, { left: true });
  }

  // the hotel's team
  stream(req: Request, res: Response): void {
    if (!this.streams.open(AuthContext.of(req), res)) throw LiveChatError.tooManyStreams();
  }

  ringing(req: Request, res: Response): void {
    this.ok(res, this.chats.ringing(AuthContext.of(req)));
  }

  openChats(req: Request, res: Response): void {
    this.ok(res, this.chats.openChats(AuthContext.of(req)));
  }

  teamRead(req: Request, res: Response): void {
    this.ok(res, this.chats.readAsTeam(AuthContext.of(req), LiveChatController.id(req)));
  }

  accept(req: Request, res: Response): void {
    this.ok(res, this.chats.accept(AuthContext.of(req), LiveChatController.id(req)));
  }

  teamSay(req: Request, res: Response): void {
    const { text, clientId } = req.body as Message;
    this.ok(res, this.chats.sayAsTeam(AuthContext.of(req), LiveChatController.id(req), text, clientId));
  }

  teamEnd(req: Request, res: Response): void {
    this.ok(res, this.chats.endAsTeam(AuthContext.of(req), LiveChatController.id(req)));
  }

  async history(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.saved.list(AuthContext.of(req), req.validated?.query as HistoryQueryBody));
  }

  async historyChat(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.saved.read(AuthContext.of(req), LiveChatController.id(req)));
  }

  private static id(req: Request): string {
    return (req.validated?.params as { id: string }).id;
  }
}
