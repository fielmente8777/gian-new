import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type {
  CategoryParams,
  ClientCategoryBody,
  CreateCategoryBody,
  UpdateCategoryBody,
} from "../dtos/admin-business-categories.dto.js";
import type { ClientParams } from "../dtos/admin-clients.dto.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type { AdminBusinessCategoriesService } from "../services/admin-business-categories.service.js";

export class AdminBusinessCategoriesController extends BaseController {
  constructor(private readonly categories: AdminBusinessCategoriesService) {
    super();
  }

  async page(_req: Request, res: Response): Promise<void> {
    this.ok(res, await this.categories.page());
  }

  async create(req: Request, res: Response): Promise<void> {
    const { name, sortOrder } = req.body as CreateCategoryBody;
    this.created(res, await this.categories.create(AdminAuthenticateMiddleware.of(req), name, sortOrder, req.ip));
  }

  async update(req: Request, res: Response): Promise<void> {
    const { code } = req.validated?.params as CategoryParams;
    this.ok(res, await this.categories.update(AdminAuthenticateMiddleware.of(req), code, req.body as UpdateCategoryBody, req.ip));
  }

  async setClient(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as ClientParams;
    const { category } = req.body as ClientCategoryBody;
    this.ok(res, await this.categories.setClientCategory(AdminAuthenticateMiddleware.of(req), ndid, category, req.ip));
  }
}
