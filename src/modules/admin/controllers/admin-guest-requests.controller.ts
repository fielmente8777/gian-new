import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { RequestStatus } from "../../guest-requests/index.js";
import type { ClientPropertyParams } from "../dtos/admin-clients.dto.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type { AdminGuestRequestsService } from "../services/admin-guest-requests.service.js";

/** GRM (guest requests) in the admin console. HTTP only. */
export class AdminGuestRequestsController extends BaseController {
  constructor(private readonly grm: AdminGuestRequestsService) {
    super();
  }

  async summary(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.grm.summary(AdminAuthenticateMiddleware.of(req)));
  }

  async requests(req: Request, res: Response): Promise<void> {
    const { ndid, hid } = req.validated?.params as ClientPropertyParams;
    const query = req.validated?.query as { status?: RequestStatus; page: number; limit: number };
    const { items, ...page } = await this.grm.requests(AdminAuthenticateMiddleware.of(req), ndid, hid, query);
    this.ok(res, items, page);
  }

  async emergencies(req: Request, res: Response): Promise<void> {
    const { ndid, hid } = req.validated?.params as ClientPropertyParams;
    const { limit } = req.validated?.query as { limit: number };
    this.ok(res, await this.grm.emergencies(AdminAuthenticateMiddleware.of(req), ndid, hid, limit));
  }

  async feedback(req: Request, res: Response): Promise<void> {
    const { ndid, hid } = req.validated?.params as ClientPropertyParams;
    const { page, limit } = req.validated?.query as { page: number; limit: number };
    const { items, ...meta } = await this.grm.feedback(AdminAuthenticateMiddleware.of(req), ndid, hid, { page, limit });
    this.ok(res, items, meta);
  }

  async setStatus(req: Request, res: Response): Promise<void> {
    const { ndid, hid, requestId } = req.validated?.params as ClientPropertyParams & { requestId: string };
    const { status } = req.body as { status: RequestStatus };
    this.ok(res, await this.grm.setStatus(AdminAuthenticateMiddleware.of(req), ndid, hid, requestId, status, req.ip));
  }
}
