import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { LOGIN_ID_MAX, MAX_VIEWERS_PER_ADD, VIEWER_AREA_IDS } from "../../viewers/index.js";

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

/** One login to make. Give a name, a Login ID, or both. */
const newViewer = z
  .object({
    name: z.string().trim().max(60).optional().meta({ description: "who will use it; left out = made from the login ID" }),
    loginId: z
      .string()
      .trim()
      .max(LOGIN_ID_MAX)
      .optional()
      .meta({ description: "an email (name@company.com) or <who>.<hotel>; left out = <name>.<hotel>" }),
    password: typedPassword.meta({ description: "8+ characters; left out = the server makes one" }),
    access: access.optional().meta({ description: "left out = everything" }),
  })
  .refine((v) => Boolean(v.name?.trim() || v.loginId?.trim()), "Give a name or a login ID");

export class CreateClientViewerDto extends BaseDto {
  static override readonly schema = newViewer;
}
export type CreateClientViewerBody = z.infer<typeof CreateClientViewerDto.schema>;

export class AddClientViewersDto extends BaseDto {
  static override readonly schema = z.object({
    viewers: z.array(newViewer).min(1).max(MAX_VIEWERS_PER_ADD),
    access: access.optional().meta({ description: "for every row without its own; left out = everything" }),
    checkOnly: z.boolean().optional().meta({ description: "check every row, make nothing" }),
  });
}
export type AddClientViewersBody = z.infer<typeof AddClientViewersDto.schema>;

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

export const addClientViewersResultSchema = z.object({
  rejected: z.boolean(),
  problems: z.array(
    z.object({ row: z.number().int(), field: z.enum(["name", "loginId", "password", "access"]), message: z.string() }),
  ),
  created: z.array(clientViewerWithPasswordSchema.extend({ row: z.number().int() })),
  failed: z.array(z.object({ row: z.number().int(), loginId: z.string().nullable(), code: z.string(), message: z.string() })),
});

export const clientViewersPageSchema = z.object({
  hotelName: z.string().nullable(),
  properties: z.array(z.object({ hid: z.string(), name: z.string().nullable() })),
  areas: z.array(z.object({ id: z.string(), label: z.string() })),
  viewers: z.array(clientViewerSchema),
});
