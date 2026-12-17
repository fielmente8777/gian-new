import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { ChatBody } from "../dtos/agent.dto.js";
import type { AgentChatService } from "../services/agent-chat.service.js";
import type { AgentProfileService } from "../services/agent-profile.service.js";

type Q = { ndid: string; hid: string };
const query = (req: Request) => (req.validated?.query ?? {}) as Q;

/** /api/v1/public/booking-agent/*: the booking engine's AI chat. HTTP only. */
export class AgentController extends BaseController {
  constructor(
    private readonly chats: AgentChatService,
    private readonly profiles: AgentProfileService,
  ) {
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

  /** The hotel's chatbot look and whether the chat is on (the engine hides the button when not). */
  async profile(req: Request, res: Response) {
    const { ndid, hid } = query(req);
    // shared caches may keep it briefly; a dashboard change shows within a few minutes
    res.setHeader("Cache-Control", "public, max-age=120");
    this.ok(res, await this.profiles.get(ndid, hid));
  }

  /** The PDF invoice of the booking made in this chat (paid online). */
  async invoice(req: Request, res: Response) {
    const { ndid, hid } = query(req);
    const file = await this.chats.invoice(ndid, hid, req.header("x-agent-session") ?? undefined, req.requestId ?? "");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${file.filename.replace(/[^\w.-]/g, "")}"`);
    res.setHeader("Cache-Control", "no-store");
    res.send(file.pdf);
  }

  async history(req: Request, res: Response) {
    const { ndid, hid } = query(req);
    res.setHeader("Cache-Control", "no-store");
    this.ok(res, await this.chats.history(ndid, hid, req.header("x-agent-session") ?? undefined));
  }
}
