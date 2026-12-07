import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

const dayOrTime = z
  .string()
  .trim()
  .refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isNaN(Date.parse(v)), "Use YYYY-MM-DD or an ISO time");

export class AnalyticsQueryDto extends BaseDto {
  static override readonly schema = z
    .object({
      hid: z.string().trim().min(1).max(32).meta({ description: "the property" }),
      range: z
        .enum(["today", "7days", "15days", "30days"])
        .optional()
        .meta({ description: "the last N business days, today included (India time)" }),
      from: dayOrTime.optional().meta({ description: "with `to`: a day (whole day, India time) or an ISO time" }),
      to: dayOrTime.optional(),
    })
    .refine((q) => Boolean(q.from) === Boolean(q.to), "Send both from and to, or neither");
}
export type AnalyticsQuery = z.infer<typeof AnalyticsQueryDto.schema>;

const countBy = z.array(z.object({ key: z.string().nullable(), count: z.number().int() }));
const windowLabel = z.object({ from: z.string(), to: z.string() });
const metric = z.object({
  value: z.number(),
  previous: z.number(),
  change: z.number().meta({ description: "percent; 100 when it went from 0 to something" }),
  trend: z.enum(["up", "down", "neutral"]),
});

export const leadStatsSchema = z.object({
  total: z.number().int(),
  converted: z.number().int().meta({ description: "stage converted / reserved" }),
  bySource: countBy.meta({ description: "per `created_from` (website, facebook, whatsapp, eazbot, …)" }),
  byStage: countBy.meta({ description: "per stage, lower case" }),
  today: z.number().int().meta({ description: "leads that came in today (India time), whatever the window" }),
  whatsappConversations: z.number().int(),
  window: windowLabel.nullable().meta({ description: "null = all time" }),
});

export const callAnalyticsSchema = z.object({
  window: windowLabel,
  summary: z.object({
    totalCalls: metric,
    successfulCalls: metric,
    missedCalls: metric,
    followUps: metric,
    totalTalkTime: metric.meta({ description: "seconds" }),
    averageDuration: metric.meta({ description: "seconds" }),
    successRate: z.number(),
    missedRate: z.number(),
  }),
  trend: z.array(
    z.object({ date: z.string(), totalCalls: z.number().int(), successfulCalls: z.number().int(), missedCalls: z.number().int() }),
  ),
  byStatus: countBy,
  byDirection: countBy,
  byStage: countBy,
  topCallers: z.array(
    z.object({
      phoneNumber: z.string().nullable(),
      totalCalls: z.number().int(),
      totalTalkTime: z.number(),
      averageDuration: z.number(),
      lastCall: z.date().nullable(),
    }),
  ),
});
