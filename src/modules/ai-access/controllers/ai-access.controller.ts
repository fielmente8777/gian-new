import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { AiAccessService } from "../services/ai-access.service.js";

/** /api/v1/ai-credits/status for the hotel dashboard. HTTP only. */
export class AiAccessController extends BaseController {
  constructor(private readonly access: AiAccessService) {
    super();
  }

  async status(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.access.access(AuthContext.of(req).ndid));
  }
}
