import { z } from "zod";

import { APP_ASSET_KINDS } from "../types/app-assets.types.js";

export const assetKey = z
  .string()
  .trim()
  .regex(/^[a-z0-9_]{1,60}$/, "Invalid asset key");
export const assetKind = z.enum(APP_ASSET_KINDS);
export const assetName = z
  .string()
  .trim()
  .min(2, "Type at least 2 characters")
  .max(60, "Keep it under 60 characters")
  // the key is made from these
  .regex(/[a-z0-9]/i, "Use at least one English letter or number");

export const appAssetSchema = z.object({
  key: z.string().meta({ description: "what the app's code asks for; never changes", example: "home_banner" }),
  name: z.string().meta({ example: "Home banner" }),
  kind: assetKind,
  url: z.string().meta({ example: "https://media.eazotel.com/app-assets/home_banner-1a2b3c4d.png" }),
  type: z.string().meta({ example: "image/png" }),
  size: z.number().int().meta({ description: "bytes" }),
  updatedAt: z.date(),
});

export const publicAppAssetsSchema = z.object({
  count: z.number().int(),
  updatedAt: z.date().nullable().meta({ description: "newest change of the assets in this answer" }),
  icons: z.array(appAssetSchema),
  images: z.array(appAssetSchema),
});
