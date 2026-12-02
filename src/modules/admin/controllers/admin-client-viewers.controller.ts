import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type {
  AddClientViewersBody,
  ClientViewerParams,
  CreateClientViewerBody,
  ResetClientViewerPasswordBody,
  SetClientViewerEnabledBody,
  SuggestClientViewerQuery,
} from "../dtos/admin-client-viewers.dto.js";
import type { ClientParams } from "../dtos/admin-clients.dto.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type { AdminClientViewersService } from "../services/admin-client-viewers.service.js";
import type { NewViewerInput } from "../../viewers/index.js";

/** A client's view-only logins: list, make (password shown once), new password, on/off, remove. */
export class AdminClientViewersController extends BaseController {
  constructor(private readonly viewers: AdminClientViewersService) {
    super();
  }

  async list(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as ClientParams;
    this.ok(res, await this.viewers.page(AdminAuthenticateMiddleware.of(req), ndid));
  }

  async suggest(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as ClientParams;
    const { name } = req.validated?.query as SuggestClientViewerQuery;
    this.ok(res, { loginId: await this.viewers.suggest(AdminAuthenticateMiddleware.of(req), ndid, name) });
  }

  async create(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as ClientParams;
    const admin = AdminAuthenticateMiddleware.of(req);
    this.created(res, await this.viewers.create(admin, ndid, AdminClientViewersController.input(req.body as CreateClientViewerBody), req.ip));
  }

  /** "Add several": every row checked first, then made one by one. */
  async createMany(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as ClientParams;
    const { viewers, access, checkOnly } = req.body as AddClientViewersBody;
    const admin = AdminAuthenticateMiddleware.of(req);
    const options = { ...(access ? { access } : {}), checkOnly: Boolean(checkOnly) };
    this.ok(res, await this.viewers.createMany(admin, ndid, viewers.map(AdminClientViewersController.input), options, req.ip));
  }

  /** A body row without empty fields. */
  static input(row: CreateClientViewerBody): NewViewerInput {
    const { name, loginId, password, access } = row;
    return {
      ...(name?.trim() ? { name } : {}),
      ...(loginId?.trim() ? { loginId } : {}),
      ...(password ? { password } : {}),
      ...(access ? { access } : {}),
    };
  }

  async resetPassword(req: Request, res: Response): Promise<void> {
    const { ndid, viewerId } = req.validated?.params as ClientViewerParams;
    const { password } = (req.body ?? {}) as ResetClientViewerPasswordBody;
    this.ok(res, await this.viewers.resetPassword(AdminAuthenticateMiddleware.of(req), ndid, viewerId, password || undefined, req.ip));
  }

  async setEnabled(req: Request, res: Response): Promise<void> {
    const { ndid, viewerId } = req.validated?.params as ClientViewerParams;
    const { enabled, access } = req.body as SetClientViewerEnabledBody;
    const changes = { ...(enabled !== undefined ? { enabled } : {}), ...(access ? { access } : {}) };
    this.ok(res, await this.viewers.update(AdminAuthenticateMiddleware.of(req), ndid, viewerId, changes, req.ip));
  }

  async remove(req: Request, res: Response): Promise<void> {
    const { ndid, viewerId } = req.validated?.params as ClientViewerParams;
    this.ok(res, await this.viewers.remove(AdminAuthenticateMiddleware.of(req), ndid, viewerId, req.ip));
  }
}
