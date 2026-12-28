import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { HomeLayoutBody, HomeLayoutQuery } from "../dtos/home-layout.dto.js";
import type { HomeLayoutService } from "../services/home-layout.service.js";

/** /api/v1/home-layout: HTTP only. */
export class HomeLayoutController extends BaseController {
  constructor(private readonly layouts: HomeLayoutService) {
    super();
  }

  async get(req: Request, res: Response): Promise<void> {
    const { hid } = req.validated?.query as HomeLayoutQuery;
    this.ok(res, await this.layouts.view(AuthContext.of(req), hid));
  }

  async save(req: Request, res: Response): Promise<void> {
    const { hid, headline, sections } = req.body as HomeLayoutBody;
    this.ok(res, await this.layouts.save(AuthContext.of(req), hid, { headline, sections }));
  }

  async reset(req: Request, res: Response): Promise<void> {
    const { hid } = req.validated?.query as HomeLayoutQuery;
    this.ok(res, await this.layouts.reset(AuthContext.of(req), hid));
  }
}
