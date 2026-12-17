import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

export class ImageUploadQueryDto extends BaseDto {
  static override readonly schema = z.object({
    hid: z.string().trim().min(1).max(32),
    folder: z.enum(["rooms", "website", "packages", "engine"]).default("rooms"),
  });
}
export type ImageUploadQuery = z.infer<typeof ImageUploadQueryDto.schema>;

export const uploadedImageSchema = z.object({
  url: z.string().meta({ description: "public https link (media.eazotel.com)" }),
  size: z.number().int(),
  type: z.string(),
});
