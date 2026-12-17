import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { appAssetSchema, assetKey, assetKind, assetName } from "../../app-assets/index.js";

export class AppAssetParamsDto extends BaseDto {
  static override readonly schema = z.object({ key: assetKey });
}
export type AppAssetParams = z.infer<typeof AppAssetParamsDto.schema>;

export class AddAppAssetQueryDto extends BaseDto {
  static override readonly schema = z.object({ name: assetName, kind: assetKind });
}
export type AddAppAssetQuery = z.infer<typeof AddAppAssetQueryDto.schema>;

export class UpdateAppAssetDto extends BaseDto {
  static override readonly schema = z
    .object({ name: assetName.optional(), kind: assetKind.optional() })
    .refine((b) => Object.keys(b).length > 0, { error: "Send at least one field to change" });
}
export type UpdateAppAssetBody = z.infer<typeof UpdateAppAssetDto.schema>;

export const adminAppAssetSchema = appAssetSchema.extend({ addedBy: z.string().nullable(), createdAt: z.date() });
export const adminAppAssetsSchema = z.object({
  assets: z.array(adminAppAssetSchema),
  maxBytes: z.number().int().meta({ description: "largest file accepted" }),
});
