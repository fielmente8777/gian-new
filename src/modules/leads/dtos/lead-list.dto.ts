import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const list = z
  .string()
  .trim()
  .transform((v) => v.split(",").map((s) => s.trim()).filter(Boolean))
  .pipe(z.array(z.string().max(100)).max(30));

export class LeadListQueryDto extends BaseDto {
  static override readonly schema = z
    .object({
      hid: z.string().trim().min(1).max(32),
      page: z.coerce.number().int().min(1).max(10_000).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(20),
      search: z.string().trim().max(200).optional(),
      from: day.optional().meta({ description: "with `to`: business days, India time" }),
      to: day.optional(),
      source: z
        .string()
        .trim()
        .max(40)
        .optional()
        .meta({ description: "the page: website, facebook, whatsapp, eazbot, instagram, …; `visitors` = no phone and no email; none = every lead" }),
      stages: list.optional().meta({ description: "comma separated, any of them" }),
      sources: list.optional().meta({ description: "comma separated, only with no `source`" }),
      notes: z.enum(["true", "false"]).optional().meta({ description: "true = has notes, false = has none" }),
      assignees: list.optional().meta({ description: "\"Attempted by\" names, comma separated; `__none` = nobody yet" }),
      convertedBy: z.string().trim().max(254).optional(),
    })
    .refine((q) => Boolean(q.from) === Boolean(q.to), "Send both from and to, or neither");
}
export type LeadListQueryInput = z.infer<typeof LeadListQueryDto.schema>;

const leadSchema = z.object({
  id: z.string(),
  hid: z.string(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  subject: z.string().nullable(),
  message: z.string().nullable(),
  source: z.string().nullable(),
  stage: z.string().nullable(),
  createdAt: z.string().nullable(),
  assignee: z.string().nullable(),
  convertedBy: z.string().nullable(),
  notesCount: z.number().int(),
  campaign: z
    .object({
      id: z.string().nullable(),
      name: z.string().nullable(),
      adId: z.string().nullable(),
      adName: z.string().nullable(),
      formId: z.string().nullable(),
    })
    .nullable(),
  instagramUsername: z.string().nullable(),
});

export const leadPageSchema = z.object({
  items: z.array(leadSchema),
  total: z.number().int(),
  page: z.number().int(),
  limit: z.number().int(),
  campaigns: z.array(z.string()).meta({ description: "Meta campaign names, for the campaign filter" }),
});
