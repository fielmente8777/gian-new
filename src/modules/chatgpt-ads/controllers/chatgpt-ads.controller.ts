import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { ConnectBody, ReportQuery } from "../dtos/chatgpt-ads.dto.js";
import type { HotelChatGptAdsService } from "../services/hotel-chatgpt-ads.service.js";

/** /api/v1/chatgpt-ads/*: the hotel dashboard's ChatGPT Ads page and Integrations card. */
export class ChatGptAdsController extends BaseController {
  constructor(private readonly hotel: HotelChatGptAdsService) {
    super();
  }

  async status(req: Request, res: Response): Promise<void> {
    const { hid } = req.validated?.query as { hid?: string };
    this.ok(res, await this.hotel.status(AuthContext.of(req), hid));
  }

  async connect(req: Request, res: Response): Promise<void> {
    const { apiKey, hid } = req.body as ConnectBody;
    this.ok(res, await this.hotel.connect(AuthContext.of(req), apiKey, hid));
  }

  async disconnect(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.hotel.disconnect(AuthContext.of(req), this.accountId(req)));
  }

  async report(req: Request, res: Response): Promise<void> {
    const q = req.validated?.query as ReportQuery;
    const range = { start: q.startDate, end: q.endDate };
    this.ok(res, await this.hotel.report(AuthContext.of(req), this.accountId(req), q.level, q.entityId ?? null, range));
  }

  async sync(req: Request, res: Response): Promise<void> {
    const { accountId } = req.body as { accountId: string };
    this.accepted(res, await this.hotel.sync(AuthContext.of(req), accountId));
  }

  async syncOnOpen(req: Request, res: Response): Promise<void> {
    const { hid } = req.body as { hid?: string };
    this.accepted(res, await this.hotel.syncOnOpen(AuthContext.of(req), hid));
  }

  private accountId(req: Request): string {
    return (req.validated?.params as { accountId: string }).accountId;
  }

  private accepted<T>(res: Response, data: T): void {
    res.status(202).json({ success: true, data });
  }
}
