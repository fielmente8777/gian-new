import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type {
  AddTeamMembersBody,
  ClientActivityQuery,
  ClientTeamMemberParams,
  SendWelcomeBody,
  UpdateTeamMemberBody,
} from "../dtos/admin-client-team.dto.js";
import type { ClientParams } from "../dtos/admin-clients.dto.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type { AdminClientTeamService } from "../services/admin-client-team.service.js";

/** A client's dashboard team (add one or many, edit, remove, sign-in email) and its activity. */
export class AdminClientTeamController extends BaseController {
  constructor(private readonly team: AdminClientTeamService) {
    super();
  }

  async page(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as ClientParams;
    this.ok(res, await this.team.page(AdminAuthenticateMiddleware.of(req), ndid));
  }

  async add(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as ClientParams;
    const { rows, sendWelcome, checkOnly } = req.body as AddTeamMembersBody;
    const admin = AdminAuthenticateMiddleware.of(req);
    this.ok(res, await this.team.add(admin, ndid, rows, { sendWelcome, checkOnly }, req.ip));
  }

  async update(req: Request, res: Response): Promise<void> {
    const { ndid, userId } = req.validated?.params as ClientTeamMemberParams;
    const { password, ...changes } = req.body as UpdateTeamMemberBody;
    const admin = AdminAuthenticateMiddleware.of(req);
    this.ok(res, await this.team.update(admin, ndid, userId, { ...changes, ...(password ? { password } : {}) }, req.ip));
  }

  async remove(req: Request, res: Response): Promise<void> {
    const { ndid, userId } = req.validated?.params as ClientTeamMemberParams;
    await this.team.remove(AdminAuthenticateMiddleware.of(req), ndid, userId, req.ip);
    this.ok(res, { removed: true });
  }

  async sendWelcome(req: Request, res: Response): Promise<void> {
    const { ndid, userId } = req.validated?.params as ClientTeamMemberParams;
    const { resend } = req.body as SendWelcomeBody;
    const admin = AdminAuthenticateMiddleware.of(req);
    this.ok(res, { outcome: await this.team.sendWelcome(admin, ndid, userId, resend, req.ip) });
  }

  async activity(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as ClientParams;
    const { limit, before, who } = req.validated?.query as ClientActivityQuery;
    const admin = AdminAuthenticateMiddleware.of(req);
    this.ok(res, await this.team.activity(admin, ndid, { limit, who, ...(before ? { before } : {}) }));
  }
}
