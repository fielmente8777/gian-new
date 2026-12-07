import { randomUUID } from "node:crypto";

import { BadRequestError, ForbiddenError, ServiceUnavailableError } from "../../../shared/errors/http-errors.js";
import type { AuthContext } from "../../auth/index.js";

export type ImageFolder = "rooms" | "website" | "packages" | "engine";

export interface ImageUploader {
  putObject(key: string, body: Buffer, contentType: string): Promise<void>;
  objectUrl(key: string): string;
}

/** the file's first bytes decide its type, never its name or the header the browser sent */
const SIGNATURES: { type: string; ext: string; test: (b: Buffer) => boolean }[] = [
  { type: "image/jpeg", ext: "jpg", test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: "image/png", ext: "png", test: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { type: "image/webp", ext: "webp", test: (b) => b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP" },
];

/**
 * Photos (room photos, …) go straight to the media S3 bucket and are served from
 * MEDIA_PUBLIC_URL (media.eazotel.com, CloudFront). Each file gets a new random name under
 * `<folder>/<ndid>/<hid>/`, so an upload never replaces another hotel's file.
 */
export class ImageUploadService {
  constructor(
    private readonly s3: ImageUploader | null,
    private readonly publicUrl: string | null,
    private readonly maxBytes: number,
  ) {}

  async upload(ctx: AuthContext, hid: string, folder: ImageFolder, body: Buffer | undefined): Promise<{ url: string; size: number; type: string }> {
    if (!this.s3) {
      throw new ServiceUnavailableError("Photo upload is not set up on this server (MEDIA_* settings)", { code: "MEDIA_UPLOAD_DISABLED" });
    }
    if (!ctx.canOpenProperty(hid)) {
      throw new ForbiddenError("You don't have access to this property", { code: "PROPERTY_ACCESS_DENIED" });
    }
    if (!body || body.length === 0) throw new BadRequestError("Send the photo as the request body", { code: "IMAGE_MISSING" });
    if (body.length > this.maxBytes) {
      throw new BadRequestError(`The photo is larger than ${Math.round(this.maxBytes / 1_048_576)} MB`, { code: "IMAGE_TOO_LARGE" });
    }
    const kind = SIGNATURES.find((s) => s.test(body));
    if (!kind) throw new BadRequestError("Only JPEG, PNG or WebP photos", { code: "IMAGE_TYPE_NOT_ALLOWED" });

    const key = `${folder}/${ctx.ndid}/${hid}/${randomUUID()}.${kind.ext}`;
    await this.s3.putObject(key, body, kind.type);
    const url = this.publicUrl ? `${this.publicUrl.replace(/\/+$/, "")}/${key}` : this.s3.objectUrl(key);
    return { url, size: body.length, type: kind.type };
  }
}
