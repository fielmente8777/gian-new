import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { ClientIntegrationAppParams, ClientPropertyBody, ExotelKeysBody } from "../dtos/admin-client-integrations.dto.js";
import type { ClientParams } from "../dtos/admin-clients.dto.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type { AdminClientIntegrationsService } from "../services/admin-client-integrations.service.js";

/** A client's Integrations tab: status per property, disconnects, Exotel keys, Meta sign-in link. */
export class AdminClientIntegrationsController extends BaseController {
  constructor(private readonly integrations: AdminClientIntegrationsService) {
    super();
  }

  async page(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as ClientParams;
    this.ok(res, await this.integrations.page(AdminAuthenticateMiddleware.of(req), ndid));
  }

  async disconnect(req: Request, res: Response): Promise<void> {
    const { ndid, app } = req.validated?.params as ClientIntegrationAppParams;
    const { hid } = req.body as ClientPropertyBody;
    this.ok(res, await this.integrations.disconnect(AdminAuthenticateMiddleware.of(req), ndid, hid, app, req.ip));
  }

  async exotelKeys(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as ClientParams;
    const { hid, ...keys } = req.body as ExotelKeysBody;
    this.ok(res, await this.integrations.saveExotelKeys(AdminAuthenticateMiddleware.of(req), ndid, hid, keys, req.ip));
  }

  async metaLink(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as ClientParams;
    const { hid } = req.body as ClientPropertyBody;
    this.ok(res, await this.integrations.metaSignInLink(AdminAuthenticateMiddleware.of(req), ndid, hid, req.ip));
  }
}
