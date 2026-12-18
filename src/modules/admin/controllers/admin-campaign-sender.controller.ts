import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { ChangeCampaignSenderBody } from "../dtos/admin-campaign-sender.dto.js";
import type { ClientParams, ClientPropertyParams } from "../dtos/admin-clients.dto.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type { AdminCampaignSenderService } from "../services/admin-campaign-sender.service.js";

/** The From address of a client's email campaigns. */
export class AdminCampaignSenderController extends BaseController {
  constructor(private readonly senders: AdminCampaignSenderService) {
    super();
  }

  async list(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as ClientParams;
    this.ok(res, await this.senders.list(AdminAuthenticateMiddleware.of(req), ndid));
  }

  async change(req: Request, res: Response): Promise<void> {
    const { ndid, hid } = req.validated?.params as ClientPropertyParams;
    const body = req.body as ChangeCampaignSenderBody;
    this.ok(res, await this.senders.change(AdminAuthenticateMiddleware.of(req), ndid, hid, body, req.ip));
  }
}
