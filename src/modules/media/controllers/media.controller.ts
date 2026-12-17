import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { ImageUploadQuery } from "../dtos/media.dto.js";
import type { ImageUploadService } from "../services/image-upload.service.js";

/** /api/v1/media. HTTP only. */
export class MediaController extends BaseController {
  constructor(private readonly images: ImageUploadService) {
    super();
  }

  async uploadImage(req: Request, res: Response): Promise<void> {
    const { hid, folder } = req.validated?.query as ImageUploadQuery;
    const body = Buffer.isBuffer(req.body) ? req.body : undefined;
    this.created(res, await this.images.upload(AuthContext.of(req), hid, folder, body));
  }
}
