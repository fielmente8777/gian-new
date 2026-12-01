import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { VIEWER_AREA_IDS } from "../../viewers/index.js";

/** What a login may see: null = all (also what is added later). */
const access = z.object({
  hids: z.array(z.string().trim().min(1).max(32)).max(200).nullable(),
  areas: z.array(z.enum(VIEWER_AREA_IDS)).nullable(),
});
const typedPassword = z.string().min(8, "The password must be at least 8 characters").max(100).optional();

const ndid = z.string().trim().min(1).max(64);
const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");

export class ClientViewerParamsDto extends BaseDto {
  static override readonly schema = z.object({ ndid, viewerId: objectId });
}
export type ClientViewerParams = z.infer<typeof ClientViewerParamsDto.schema>;

export class CreateClientViewerDto extends BaseDto {
  static override readonly schema = z.object({
    name: z.string().trim().min(2).max(60).meta({ description: "who will use it, e.g. Spectra" }),
    loginId: z.string().trim().max(40).optional().meta({ description: "leave out to get <name>.<hotel>" }),
    password: typedPassword.meta({ description: "8+ characters; left out = the server makes one" }),
    access: access.optional().meta({ description: "left out = everything" }),
  });
}
export type CreateClientViewerBody = z.infer<typeof CreateClientViewerDto.schema>;

export class SetClientViewerEnabledDto extends BaseDto {
  static override readonly schema = z
    .object({ enabled: z.boolean().optional(), access: access.optional() })
    .refine((v) => v.enabled !== undefined || v.access !== undefined, "Send enabled or access");
}

export class ResetClientViewerPasswordDto extends BaseDto {
  static override readonly schema = z.object({ password: typedPassword });
}
export type ResetClientViewerPasswordBody = z.infer<typeof ResetClientViewerPasswordDto.schema>;
export type SetClientViewerEnabledBody = z.infer<typeof SetClientViewerEnabledDto.schema>;

export class SuggestClientViewerQueryDto extends BaseDto {
  static override readonly schema = z.object({ name: z.string().trim().min(1).max(60) });
}
export type SuggestClientViewerQuery = z.infer<typeof SuggestClientViewerQueryDto.schema>;

const actor = z.object({ kind: z.enum(["staff", "member"]), id: z.string().nullable(), email: z.string().nullable(), name: z.string().nullable() });

export const clientViewerSchema = z.object({
  id: z.string(),
  userId: z.string(),
  loginId: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  access,
  createdAt: z.date(),
  createdBy: actor,
  lastLoginAt: z.date().nullable(),
  passwordChangedAt: z.date(),
});

export const clientViewerWithPasswordSchema = z.object({
  viewer: clientViewerSchema,
  password: z.string().nullable().meta({ description: "the one the server made, in this answer only; null when typed" }),
});

export const clientViewersPageSchema = z.object({
  hotelName: z.string().nullable(),
  properties: z.array(z.object({ hid: z.string(), name: z.string().nullable() })),
  areas: z.array(z.object({ id: z.string(), label: z.string() })),
  viewers: z.array(clientViewerSchema),
});
