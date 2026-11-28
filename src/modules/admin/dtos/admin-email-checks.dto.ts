import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

const dailyLimit = z.number().int().min(0).max(1_000_000);

/** Any of the three; what is left out stays as it is. */
export class SaveEmailChecksDto extends BaseDto {
  static override readonly schema = z
    .object({
      enabled: z.boolean().optional().meta({ description: "gian's paid \"Check mailboxes\" on (true) or off" }),
      dailyMaxPerClient: dailyLimit.optional().meta({ description: "addresses one client may have checked per 24 h (0 = none)" }),
      dailyMaxTotal: dailyLimit.optional().meta({ description: "addresses all clients together may have checked per 24 h" }),
    })
    .refine((value) => Object.values(value).some((v) => v !== undefined), "Change at least one setting");
}
export type SaveEmailChecksBody = z.infer<typeof SaveEmailChecksDto.schema>;

// ── responses ───────────────────────────────────────────────────────────────

const usage = z.object({
  checked: z.number().int(),
  missing: z.number().int().meta({ description: "mailboxes that don't exist" }),
  runs: z.number().int(),
  costUsd: z.number(),
});

export const emailChecksSchema = z.object({
  mailboxCheck: z.object({
    enabled: z.boolean(),
    savedHere: z
      .boolean()
      .meta({ description: "false = never saved in the console: gian follows its MAILBOX_CHECK setting (off by default)" }),
    dailyMaxPerClient: z.number().int(),
    dailyMaxTotal: z.number().int(),
    pricePerCheckUsd: z.number(),
    updatedAt: z.iso.datetime().nullable(),
    updatedBy: z.string().nullable(),
  }),
  usage: z.object({
    today: usage.meta({ description: "the last 24 hours" }),
    month: usage.meta({ description: "since the 1st of this month (UTC)" }),
  }),
  runs: z.array(
    z.object({
      ndid: z.string(),
      hotelName: z.string().nullable(),
      status: z.string(),
      checked: z.number().int(),
      total: z.number().int(),
      missing: z.number().int(),
      costUsd: z.number(),
      startedAt: z.iso.datetime(),
    }),
  ),
});
