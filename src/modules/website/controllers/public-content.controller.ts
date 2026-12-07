import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { PublicPhotosQuery } from "../dtos/gallery.dto.js";
import type { ContentService } from "../services/content.service.js";
import type { GalleryService } from "../services/gallery.service.js";

/** /api/v1/public/website-content: a property's whole website content, no sign-in. HTTP only. */
export class PublicContentController extends BaseController {
  constructor(
    private readonly gallery: GalleryService,
    private readonly content: ContentService,
  ) {
    super();
  }

  async all(req: Request, res: Response): Promise<void> {
    const { id, hid } = req.validated?.query as PublicPhotosQuery;
    const [photos, content] = await Promise.all([this.gallery.publicLibrary(id, hid), this.content.publicContent(id, hid)]);
    // the same for every visitor: browsers and CDNs may keep it a minute
    res.setHeader("Cache-Control", "public, max-age=60");
    this.ok(res, { photos, ...content });
  }
}
