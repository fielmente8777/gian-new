import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { ROWS_PER_CALL } from "../services/import.service.js";
import { CATEGORY_ICONS } from "../services/category-catalog.js";
import { COLUMN_FIELDS } from "../services/column-mapper.js";
import { MAX_RECIPIENTS } from "../services/outreach.service.js";
import { ACCESS_STATUSES, CHANNELS, PARTNER_STATUSES, SEGMENT_KEY } from "../types/trade-directory.types.js";

// a category key; which ones exist is in the database (CategoryCatalog), so only the shape is checked here
const segmentKey = z.string().trim().regex(SEGMENT_KEY, "Unknown category");

/** biggest HTML design accepted (the route allows a larger body for it, see LARGE_BODY_PATHS) */
export const MAX_DESIGN_CHARS = 500_000;

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");
const text = (max: number) => z.string().trim().max(max).nullable().optional();

// several categories: an array in JSON bodies, "travel_agent,yoga_retreat" in a query string
const segments = z.preprocess(
  (v) => (typeof v === "string" ? v.split(",").filter(Boolean) : v),
  z.array(segmentKey).max(50).optional(),
);
const filter = {
  segment: segmentKey.optional(),
  segments,
  state: z.string().trim().max(80).optional(),
  city: z.string().trim().max(80).optional(),
  reach: z.enum(["email", "whatsapp", "phone"]).optional(),
  search: z.string().trim().max(120).optional(),
};
const filterSchema = z.object({ ...filter, status: z.enum(PARTNER_STATUSES).optional() });
const page = {
  limit: z.coerce.number().int().min(1).max(100).default(25),
  after: objectId.optional().meta({ description: "nextCursor of the previous page" }),
};

// ── hotel dashboard ──────────────────────────────────────────────────────────

/** `pool`: directory = Eazotel's shared list (needs access), mine = the client's own contacts */
export class ClientListQueryDto extends BaseDto {
  static override readonly schema = z.object({
    pool: z.enum(["directory", "mine"]).default("directory"),
    ...filter,
    ...page,
    hidden: z
      .enum(["true", "false", "1", "0"])
      .optional()
      .transform((v) => v === "true" || v === "1")
      .meta({ description: "true: only the directory contacts this client hid (to show them again)" }),
  });
}
export type ClientListQuery = z.infer<typeof ClientListQueryDto.schema>;

/** both = Eazotel's list (needs access) and the client's own contacts together */
const clientPool = z.enum(["directory", "mine", "both"]).default("directory");

export class ClientPoolQueryDto extends BaseDto {
  static override readonly schema = z.object({ pool: clientPool });
}
export type ClientPoolQuery = z.infer<typeof ClientPoolQueryDto.schema>;

export class PartnerBodyDto extends BaseDto {
  static override readonly schema = z.object({
    company: text(160),
    person: text(160),
    designation: text(120),
    phones: z.array(z.string().trim().max(40)).max(6).default([]),
    emails: z.array(z.string().trim().max(254)).max(6).default([]),
    city: text(80),
    state: text(80),
    segment: segmentKey.optional().meta({ description: "left out: worked out from the row" }),
    niche: text(120),
    grade: text(20),
    address: text(400),
    website: text(200),
    instagram: text(120),
    leadSource: text(160),
    notes: text(1000),
  });
}
export type PartnerBody = z.infer<typeof PartnerBodyDto.schema>;

export class PartnerParamsDto extends BaseDto {
  static override readonly schema = z.object({ id: objectId });
}
export type PartnerParams = z.infer<typeof PartnerParamsDto.schema>;

export class BulkDeleteDto extends BaseDto {
  static override readonly schema = z.object({ ids: z.array(objectId).min(1).max(1000) });
}
export type BulkDeleteBody = z.infer<typeof BulkDeleteDto.schema>;

/** hide (or show again) contacts for this client only */
export class HideContactsDto extends BaseDto {
  static override readonly schema = z.object({ ids: z.array(objectId).min(1).max(1000) });
}
export type HideContactsBody = z.infer<typeof HideContactsDto.schema>;

const addList = (max: number) => z.array(z.string().trim().min(3).max(max)).max(3).optional();

/** a client's correction to a contact of Eazotel's directory (its numbers and emails stay masked) */
export class DirectoryEditDto extends BaseDto {
  static override readonly schema = z.object({
    company: text(160),
    person: text(160),
    designation: text(120),
    city: text(80),
    state: text(80),
    segment: segmentKey.optional(),
    niche: text(120),
    addPhones: addList(40).meta({ description: "numbers to add (saved ones are never removed)" }),
    addEmails: addList(254).meta({ description: "emails to add" }),
  });
}
export type DirectoryEditBody = z.infer<typeof DirectoryEditDto.schema>;

export class WhatsappContactsQueryDto extends BaseDto {
  static override readonly schema = z.object({ segments });
}
export type WhatsappContactsQuery = z.infer<typeof WhatsappContactsQueryDto.schema>;

export class StartImportDto extends BaseDto {
  static override readonly schema = z
    .object({
      kind: z.enum(["file", "link"]),
      fileName: z.string().trim().max(200).optional(),
      url: z.string().trim().max(2000).optional(),
      expectedRows: z.number().int().min(0).max(200_000).optional(),
      columns: z
        .array(z.enum([...COLUMN_FIELDS, "ignore"]))
        .max(80)
        .optional()
        .meta({ description: "what each column holds, one per header (from the import AI / staff)" }),
      segment: segmentKey
        .optional()
        .meta({ description: "for rows the import can't place; left out: guessed from the sheet / file name, else unsorted" }),
    })
    .refine((b) => b.kind !== "link" || Boolean(b.url), { message: "url is required for a link import", path: ["url"] });
}
export type StartImportBody = z.infer<typeof StartImportDto.schema>;

const words = z.array(z.string().trim().min(2).max(40)).max(30);
export class CreateCategoryDto extends BaseDto {
  static override readonly schema = z.object({
    label: z.string().trim().min(2).max(60),
    keywords: words.optional(),
    nameKeywords: words.optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    icon: z.enum(CATEGORY_ICONS).optional(),
  });
}
export type CreateCategoryBody = z.infer<typeof CreateCategoryDto.schema>;

export class UpdateCategoryDto extends BaseDto {
  static override readonly schema = CreateCategoryDto.schema.partial();
}
export type UpdateCategoryBody = z.infer<typeof UpdateCategoryDto.schema>;

export class CategoryParamsDto extends BaseDto {
  static override readonly schema = z.object({ key: z.string().regex(SEGMENT_KEY) });
}
export type CategoryParams = z.infer<typeof CategoryParamsDto.schema>;

const cell = z.union([z.string().max(4000), z.number(), z.boolean(), z.null()]);
export class ImportRowsDto extends BaseDto {
  static override readonly schema = z.object({
    headers: z.array(z.string().max(200)).min(1).max(80),
    rows: z.array(z.array(cell).max(80)).max(ROWS_PER_CALL),
    last: z.boolean().default(false).meta({ description: "true on the final batch: closes the import" }),
  });
}
export type ImportRowsBody = z.infer<typeof ImportRowsDto.schema>;

/** a sheet's header and a few rows, for the import AI */
export class AnalyzeImportDto extends BaseDto {
  static override readonly schema = z.object({
    fileName: z.string().trim().max(200).default(""),
    sheetName: z.string().trim().max(120).default(""),
    headers: z.array(z.string().max(200)).min(1).max(80),
    rows: z.array(z.array(cell).max(80)).max(8),
  });
}
export type AnalyzeImportBody = z.infer<typeof AnalyzeImportDto.schema>;

export class ImportParamsDto extends BaseDto {
  static override readonly schema = z.object({ importId: objectId });
}
export type ImportParams = z.infer<typeof ImportParamsDto.schema>;

export class AccessRequestDto extends BaseDto {
  static override readonly schema = z.object({ note: z.string().trim().max(500).optional() });
}
export type AccessRequestBody = z.infer<typeof AccessRequestDto.schema>;

// WhatsApp from Eazotel's number is paid from this property's WhatsApp wallet
const payerHid = z.string().trim().min(1).max(64).optional().meta({ description: "WhatsApp: the property whose WhatsApp wallet pays" });

const selection = {
  ids: z.array(objectId).min(1).max(MAX_RECIPIENTS).optional(),
  filter: filterSchema.optional().meta({ description: "everyone matching, instead of ids" }),
};

export class OutreachPreviewDto extends BaseDto {
  static override readonly schema = z
    .object({ channel: z.enum(CHANNELS), pool: clientPool, hid: payerHid, ...selection })
    .refine((b) => b.ids || b.filter, { message: "Pick contacts (ids) or a filter" });
}
export type OutreachPreviewBody = z.infer<typeof OutreachPreviewDto.schema>;

export class CreateOutreachDto extends BaseDto {
  static override readonly schema = z
    .object({
      channel: z.enum(CHANNELS),
      pool: clientPool,
      hid: payerHid,
      ...selection,
      subject: z.string().trim().min(1).max(200).optional(),
      message: z.string().trim().min(1).max(20_000).optional(),
      html: z
        .string()
        .max(MAX_DESIGN_CHARS, "The email design is too big (over 500 KB). Use hosted pictures, not pasted ones.")
        .optional()
        .meta({ description: "email: an HTML design; the stop link is added at the end" }),
      template: z.string().trim().max(512).optional(),
      audience: z.string().trim().max(200).optional().meta({ description: "label for the outreach log" }),
    })
    .refine((b) => b.ids || b.filter, { message: "Pick contacts (ids) or a filter" })
    .refine((b) => b.channel !== "email" || (b.subject && (b.message || b.html)), {
      message: "Email needs a subject and a message or design",
    });
}
export type CreateOutreachBody = z.infer<typeof CreateOutreachDto.schema>;

export class OutreachParamsDto extends BaseDto {
  static override readonly schema = z.object({ campaignId: objectId });
}
export type OutreachParams = z.infer<typeof OutreachParamsDto.schema>;

export class OptOutQueryDto extends BaseDto {
  static override readonly schema = z.object({ p: z.string().max(40), s: z.string().max(80) });
}
export type OptOutQuery = z.infer<typeof OptOutQueryDto.schema>;

// ── admin console ────────────────────────────────────────────────────────────

/** pool: shared = Eazotel's directory; clients = every client's own contacts; client = one client's (ndid) */
export class AdminListQueryDto extends BaseDto {
  static override readonly schema = z.object({
    pool: z.enum(["shared", "clients", "client", "all"]).default("shared"),
    ndid: z.string().trim().max(64).optional(),
    ...filter,
    status: z.enum(PARTNER_STATUSES).optional(),
    createdBy: z.enum(["admin", "client"]).optional(),
    clientAction: z.enum(["edited", "hidden"]).optional().meta({ description: "edited / hidden or deleted by a client" }),
    ...page,
  });
}
export type AdminListQuery = z.infer<typeof AdminListQueryDto.schema>;

const adminFilter = z.object({
  ...filter,
  status: z.enum(PARTNER_STATUSES).optional(),
  createdBy: z.enum(["admin", "client"]).optional(),
  clientAction: z.enum(["edited", "hidden"]).optional(),
});
const adminSelection = {
  ids: z.array(objectId).min(1).max(5_000).optional(),
  filter: adminFilter.optional().meta({ description: "everything matching, instead of ids" }),
};

// no bulk "review": contacts go to review only for a reason (import checks, client edits)
export const BULK_ACTIONS = ["approve", "hide", "show", "restore", "delete"] as const;

/** a console bulk action on the ticked contacts, or on everything matching the filter */
export class AdminBulkDto extends BaseDto {
  static override readonly schema = z
    .object({ action: z.enum(BULK_ACTIONS), ...adminSelection })
    .refine((b) => b.ids || b.filter, { message: "Pick contacts (ids) or a filter" });
}
export type AdminBulkBody = z.infer<typeof AdminBulkDto.schema>;

/** a page of contacts to export (Excel / CSV / PDF are made in the console) */
export class AdminExportDto extends BaseDto {
  static override readonly schema = z.object({
    ...adminSelection,
    after: objectId.optional(),
    limit: z.number().int().min(1).max(1_000).default(1_000),
  });
}
export type AdminExportBody = z.infer<typeof AdminExportDto.schema>;

export class AdminPoolQueryDto extends BaseDto {
  static override readonly schema = z.object({
    pool: z.enum(["shared", "clients", "client", "all"]).default("shared"),
    ndid: z.string().trim().max(64).optional(),
  });
}
export type AdminPoolQuery = z.infer<typeof AdminPoolQueryDto.schema>;

/** keep `intoId`, fold the contact in the path into it */
export class MergePartnerDto extends BaseDto {
  static override readonly schema = z.object({ intoId: objectId.meta({ description: "the contact that is kept" }) });
}
export type MergePartnerBody = z.infer<typeof MergePartnerDto.schema>;

export class PartnerStatusDto extends BaseDto {
  static override readonly schema = z.object({ status: z.enum(PARTNER_STATUSES) });
}
export type PartnerStatusBody = z.infer<typeof PartnerStatusDto.schema>;

export class AccessListQueryDto extends BaseDto {
  static override readonly schema = z.object({ status: z.enum(ACCESS_STATUSES).optional() });
}
export type AccessListQuery = z.infer<typeof AccessListQueryDto.schema>;

export class AccessParamsDto extends BaseDto {
  static override readonly schema = z.object({ ndid: z.string().trim().min(1).max(64) });
}
export type AccessParams = z.infer<typeof AccessParamsDto.schema>;

/** the categories of Eazotel's directory a client may use; null or [] = every category */
const accessSegments = z
  .array(segmentKey)
  .max(60)
  .nullable()
  .meta({ description: "e.g. [\"travel_agent\"]: only travel agents. null or [] = every category." });

export class AccessDecisionDto extends BaseDto {
  static override readonly schema = z.object({
    status: z.enum(["approved", "rejected", "revoked"]),
    segments: accessSegments.optional().meta({ description: "only with approved; left out = keep what was set before" }),
    note: z.string().trim().max(500).nullable().optional().meta({ description: "staff's note, e.g. who asked for it" }),
  });
}
export type AccessDecisionBody = z.infer<typeof AccessDecisionDto.schema>;

export class AccessBulkDecisionDto extends BaseDto {
  static override readonly schema = z.object({
    ndids: z.array(z.string().trim().min(1).max(64)).min(1).max(500),
    status: z.enum(["approved", "rejected", "revoked"]),
  });
}
export type AccessBulkDecisionBody = z.infer<typeof AccessBulkDecisionDto.schema>;

export class AccessSegmentsDto extends BaseDto {
  static override readonly schema = z.object({ segments: accessSegments });
}
export type AccessSegmentsBody = z.infer<typeof AccessSegmentsDto.schema>;

export class OutreachListQueryDto extends BaseDto {
  static override readonly schema = z.object({ ndid: z.string().trim().max(64).optional() });
}
export type OutreachListQuery = z.infer<typeof OutreachListQueryDto.schema>;
