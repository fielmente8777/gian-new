import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { AppAssetKind, AppAssetsPort } from "../types/app-assets.types.js";

/** The list the mobile app downloads. HTTP only. */
export class AppAssetsController extends BaseController {
  constructor(private readonly assets: Pick<AppAssetsPort, "list">) {
    super();
  }

  async publicList(_req: Request, res: Response): Promise<void> {
    const assets = (await this.assets.list())
      // who added it stays in the console
      .map(({ key, name, kind, url, type, size, updatedAt }) => ({ key, name, kind, url, type, size, updatedAt }));
    const newest = assets.reduce<Date | null>((max, a) => (!max || a.updatedAt > max ? a.updatedAt : max), null);
    const ofKind = (kind: AppAssetKind) => assets.filter((a) => a.kind === kind);
    res.setHeader("Cache-Control", "public, max-age=60");
    this.ok(res, { count: assets.length, updatedAt: newest, icons: ofKind("icon"), images: ofKind("image") });
  }
}
