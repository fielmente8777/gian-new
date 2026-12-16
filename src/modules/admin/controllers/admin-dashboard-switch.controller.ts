import type { Request, Response } from "express";
import type { z } from "zod";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { SubscriptionsPort } from "../../subscriptions/index.js";
import { ClientResponseDto, type ClientListQuery, type switchPageSchema } from "../dtos/admin-clients.dto.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type { AdminClientsService } from "../services/admin-clients.service.js";

/** /api/v1/admin/dashboard-switch/*: the hotel dashboard's account switcher. */
export class AdminDashboardSwitchController extends BaseController {
  constructor(
    private readonly clients: AdminClientsService,
    private readonly subscriptions: Pick<SubscriptionsPort, "stoppedNdids">,
  ) {
    super();
  }

  /** The clients this person may open, each with whether its services run (not paused or ended). */
  async list(req: Request, res: Response): Promise<void> {
    const query = req.validated?.query as ClientListQuery;
    const [page, stopped] = await Promise.all([
      this.clients.list(AdminAuthenticateMiddleware.of(req), query),
      this.subscriptions.stoppedNdids(true, new Date()),
    ]);
    const off = new Set(stopped);
    const { items, nextCursor } = ClientResponseDto.page(page);
    const body: z.infer<typeof switchPageSchema> = {
      items: items.map((item) => ({ ...item, active: !off.has(item.ndid) })),
      nextCursor,
    };
    this.ok(res, body);
  }
}
