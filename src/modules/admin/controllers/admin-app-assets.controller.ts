import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { AddAppAssetQuery, AppAssetParams, UpdateAppAssetBody } from "../dtos/admin-app-assets.dto.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type { AdminAppAssetsService } from "../services/admin-app-assets.service.js";

export class AdminAppAssetsController extends BaseController {
  constructor(private readonly assets: AdminAppAssetsService) {
    super();
  }

  async page(_req: Request, res: Response): Promise<void> {
    this.ok(res, await this.assets.page());
  }

  async add(req: Request, res: Response): Promise<void> {
    const { name, kind } = req.validated?.query as AddAppAssetQuery;
    const file = AdminAppAssetsController.file(req);
    this.created(res, await this.assets.add(AdminAuthenticateMiddleware.of(req), name, kind, file, req.ip));
  }

  async replaceFile(req: Request, res: Response): Promise<void> {
    const { key } = req.validated?.params as AppAssetParams;
    const file = AdminAppAssetsController.file(req);
    this.ok(res, await this.assets.replaceFile(AdminAuthenticateMiddleware.of(req), key, file, req.ip));
  }

  async update(req: Request, res: Response): Promise<void> {
    const { key } = req.validated?.params as AppAssetParams;
    this.ok(
      res,
      await this.assets.update(AdminAuthenticateMiddleware.of(req), key, req.body as UpdateAppAssetBody, req.ip),
    );
  }

  async remove(req: Request, res: Response): Promise<void> {
    const { key } = req.validated?.params as AppAssetParams;
    await this.assets.remove(AdminAuthenticateMiddleware.of(req), key, req.ip);
    this.noContent(res);
  }

  private static file(req: Request): Buffer | undefined {
    return Buffer.isBuffer(req.body) ? req.body : undefined;
  }
}
