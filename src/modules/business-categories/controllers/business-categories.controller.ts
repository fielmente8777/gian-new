import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { BusinessCategoriesService } from "../services/business-categories.service.js";
import type { ClientCategoryService } from "../services/client-category.service.js";
import type { CategoryChoice } from "../types/business-categories.types.js";

export class BusinessCategoriesController extends BaseController {
  constructor(
    private readonly categories: BusinessCategoriesService,
    private readonly client: ClientCategoryService,
  ) {
    super();
  }

  /** onboarding and any public form: active categories, code and name only */
  async publicList(_req: Request, res: Response): Promise<void> {
    const list = await this.categories.list();
    res.setHeader("Cache-Control", "public, max-age=300");
    this.ok(res, list.map(({ code, name }) => ({ code, name })));
  }

  async mine(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.client.view(AuthContext.of(req)));
  }

  async setMine(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.client.set(AuthContext.of(req), req.body as CategoryChoice));
  }
}
