import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { ChatBody } from "../dtos/agent.dto.js";
import type { AgentChatService } from "../services/agent-chat.service.js";

type Q = { ndid: string; hid: string };
const query = (req: Request) => (req.validated?.query ?? {}) as Q;

/** /api/v1/public/booking-agent/*: the booking engine's AI chat. HTTP only. */
export class AgentController extends BaseController {
  constructor(private readonly chats: AgentChatService) {
    super();
  }

  async chat(req: Request, res: Response) {
    const { ndid, hid } = query(req);
    const body = req.body as ChatBody;
    const result = await this.chats.chat({
      ndid,
      hid,
      requestId: req.requestId ?? "",
      ...(body.sessionToken ? { sessionToken: body.sessionToken } : {}),
      ...(body.message ? { message: body.message } : {}),
      ...(body.action ? { action: body.action } : {}),
    });
    res.setHeader("Cache-Control", "no-store");
    this.ok(res, result);
  }

  async history(req: Request, res: Response) {
    const { ndid, hid } = query(req);
    res.setHeader("Cache-Control", "no-store");
    this.ok(res, await this.chats.history(ndid, hid, req.header("x-agent-session") ?? undefined));
  }
}
