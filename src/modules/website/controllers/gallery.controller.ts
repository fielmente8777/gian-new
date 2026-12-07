import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { AddImagesBody, EngineBannerBody, PublicPhotosQuery, RemoveImageBody, ReorderBody } from "../dtos/gallery.dto.js";
import type { GalleryService } from "../services/gallery.service.js";

/** /api/v1/website/gallery. HTTP only. */
export class GalleryController extends BaseController {
  constructor(private readonly gallery: GalleryService) {
    super();
  }

  async view(req: Request, res: Response): Promise<void> {
    const { hid } = req.validated?.query as { hid: string };
    this.ok(res, await this.gallery.view(AuthContext.of(req), hid));
  }

  async library(req: Request, res: Response): Promise<void> {
    const { hid } = req.validated?.query as { hid: string };
    this.ok(res, await this.gallery.library(AuthContext.of(req), hid));
  }

  async publicLibrary(req: Request, res: Response): Promise<void> {
    const { id, hid } = req.validated?.query as PublicPhotosQuery;
    // the same for every visitor: browsers and CDNs may keep it a minute
    res.setHeader("Cache-Control", "public, max-age=60");
    this.ok(res, await this.gallery.publicLibrary(id, hid));
  }

  async add(req: Request, res: Response): Promise<void> {
    const { hid, category, images } = req.body as AddImagesBody;
    this.ok(res, await this.gallery.addImages(AuthContext.of(req), hid, category, images));
  }

  async remove(req: Request, res: Response): Promise<void> {
    const { hid, category, image } = req.body as RemoveImageBody;
    this.ok(res, await this.gallery.removeImage(AuthContext.of(req), hid, category, image));
  }

  async reorder(req: Request, res: Response): Promise<void> {
    const { hid, category, images } = req.body as ReorderBody;
    this.ok(res, await this.gallery.reorder(AuthContext.of(req), hid, category, images));
  }

  async engineBanner(req: Request, res: Response): Promise<void> {
    const { hid, image } = req.body as EngineBannerBody;
    this.ok(res, await this.gallery.setEngineBanner(AuthContext.of(req), hid, image));
  }
}
