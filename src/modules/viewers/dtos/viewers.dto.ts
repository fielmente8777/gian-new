import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { VIEWER_AREA_IDS } from "../constants/viewer-areas.js";
import { LOGIN_ID_MAX, MAX_VIEWERS_PER_ADD } from "../constants/viewer-login.js";

/** What a login may see: null = all (also what is added later). */
export const viewerAccessSchema = z.object({
  hids: z.array(z.string().trim().min(1).max(32)).max(200).nullable().meta({ description: "properties; null = all" }),
  areas: z.array(z.enum(VIEWER_AREA_IDS)).nullable().meta({ description: "areas; null = all (never Team management)" }),
});

/** A password typed by a person: 8 to 100 characters. Left out = the server makes one. */
const typedPassword = z.string().min(8, "The password must be at least 8 characters").max(100).optional();

export class ViewerLoginDto extends BaseDto {
  static override readonly schema = z.object({
    loginId: z
      .string()
      .trim()
      .min(1)
      .max(LOGIN_ID_MAX)
      .meta({ description: "e.g. spectra.northwellness or name@company.com" }),
    password: z.string().min(1).max(200),
  });
}
export type ViewerLoginBody = z.infer<typeof ViewerLoginDto.schema>;

/** One login to make. Give a name, a Login ID, or both. */
export const newViewerSchema = z
  .object({
    name: z
      .string()
      .trim()
      .max(60)
      .optional()
      .meta({ description: "who will use it, e.g. Spectra; left out = made from the login ID" }),
    loginId: z
      .string()
      .trim()
      .max(LOGIN_ID_MAX)
      .optional()
      .meta({ description: "an email (name@company.com) or <who>.<hotel>; left out = <name>.<hotel>, made unique" }),
    password: typedPassword,
    access: viewerAccessSchema.optional().meta({ description: "left out = everything" }),
  })
  .refine((v) => Boolean(v.name?.trim() || v.loginId?.trim()), "Give a name or a login ID");

export class CreateViewerDto extends BaseDto {
  static override readonly schema = newViewerSchema;
}
export type CreateViewerBody = z.infer<typeof CreateViewerDto.schema>;

/** "Add several": up to MAX_VIEWERS_PER_ADD logins; `access` for rows without their own. */
export const addViewersSchema = z.object({
  viewers: z.array(newViewerSchema).min(1).max(MAX_VIEWERS_PER_ADD),
  access: viewerAccessSchema.optional().meta({ description: "for every row without its own; left out = everything" }),
  checkOnly: z.boolean().optional().meta({ description: "check every row, make nothing" }),
});

export class AddViewersDto extends BaseDto {
  static override readonly schema = addViewersSchema;
}
export type AddViewersBody = z.infer<typeof AddViewersDto.schema>;

/** Switch on/off, or change what it may see (or both). */
export class SetViewerEnabledDto extends BaseDto {
  static override readonly schema = z
    .object({ enabled: z.boolean().optional(), access: viewerAccessSchema.optional() })
    .refine((v) => v.enabled !== undefined || v.access !== undefined, "Send enabled or access");
}
export type SetViewerEnabledBody = z.infer<typeof SetViewerEnabledDto.schema>;

export class ResetViewerPasswordDto extends BaseDto {
  static override readonly schema = z.object({ password: typedPassword });
}
export type ResetViewerPasswordBody = z.infer<typeof ResetViewerPasswordDto.schema>;

/** Pages a view-only login opened, reported by the dashboard (at most 20 per call). */
export class ViewerActivityDto extends BaseDto {
  static override readonly schema = z.object({
    events: z
      .array(
        z.object({
          page: z.string().trim().min(1).max(200),
          label: z.string().trim().min(1).max(120),
          hid: z.string().trim().max(32).nullable().optional(),
        }),
      )
      .min(1)
      .max(20),
  });
}
export type ViewerActivityBody = z.infer<typeof ViewerActivityDto.schema>;

export class ViewerParamsDto extends BaseDto {
  static override readonly schema = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });
}
export type ViewerParams = z.infer<typeof ViewerParamsDto.schema>;

export class SuggestLoginIdQueryDto extends BaseDto {
  static override readonly schema = z.object({ name: z.string().trim().min(1).max(60) });
}
export type SuggestLoginIdQuery = z.infer<typeof SuggestLoginIdQueryDto.schema>;

// ---- answers (documented) ----

const actorSchema = z.object({
  kind: z.enum(["staff", "member"]),
  id: z.string().nullable(),
  email: z.string().nullable(),
  name: z.string().nullable(),
});

export const viewerSchema = z.object({
  id: z.string(),
  userId: z.string(),
  loginId: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  access: viewerAccessSchema,
  createdAt: z.date(),
  createdBy: actorSchema,
  lastLoginAt: z.date().nullable(),
  passwordChangedAt: z.date(),
});

export const viewerWithPasswordSchema = z.object({
  viewer: viewerSchema,
  password: z.string().nullable().meta({ description: "the one the server made, in this answer only; null when typed" }),
});

export const addViewersResultSchema = z.object({
  rejected: z.boolean().meta({ description: "true = nothing made, see problems" }),
  problems: z.array(
    z.object({ row: z.number().int(), field: z.enum(["name", "loginId", "password", "access"]), message: z.string() }),
  ),
  created: z.array(viewerWithPasswordSchema.extend({ row: z.number().int() })),
  failed: z.array(z.object({ row: z.number().int(), loginId: z.string().nullable(), code: z.string(), message: z.string() })),
});

export const viewersPageSchema = z.object({
  hotelName: z.string().nullable(),
  properties: z.array(z.object({ hid: z.string(), name: z.string().nullable() })),
  areas: z.array(z.object({ id: z.string(), label: z.string() })),
  viewers: z.array(viewerSchema),
});

export const viewerSignInSchema = z.object({
  token: z.string(),
  expiresAt: z.date(),
  viewer: z.object({ loginId: z.string(), name: z.string(), hotelName: z.string().nullable() }),
});
