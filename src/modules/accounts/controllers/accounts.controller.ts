import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { CreateAccountBody, CreatePropertyBody } from "../dtos/accounts.dto.js";
import type { AccountProvisioningService } from "../services/account-provisioning.service.js";
import type { PropertiesService } from "../services/properties.service.js";

export class AccountsController extends BaseController {
  constructor(
    private readonly accounts: AccountProvisioningService,
    private readonly properties: PropertiesService,
  ) {
    super();
  }

  async create(req: Request, res: Response): Promise<void> {
    const result = await this.accounts.create(AuthContext.of(req), req.body as CreateAccountBody);
    if (result.created) this.created(res, result);
    else this.ok(res, result);
  }

  async addProperty(req: Request, res: Response): Promise<void> {
    this.created(res, await this.properties.add(AuthContext.of(req), req.body as CreatePropertyBody));
  }
}
