import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { SessionViewService } from "../services/session-view.service.js";

/** /api/v1/session: the hotel dashboard's start-up call. */
export class SessionController extends BaseController {
  constructor(private readonly view: SessionViewService) {
    super();
  }

  async get(req: Request, res: Response): Promise<void> {
    // per person and private: never kept by a browser or proxy cache
    res.setHeader("Cache-Control", "no-store");
    this.ok(res, await this.view.load(AuthContext.of(req)));
  }
}
