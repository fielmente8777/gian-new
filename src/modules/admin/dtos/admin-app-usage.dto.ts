import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

export class AppUsageQueryDto extends BaseDto {
  static override readonly schema = z.object({
    days: z
      .enum(["7", "28", "90"])
      .default("28")
      .transform(Number)
      .meta({ description: "whole days, up to yesterday" }),
  });
}
export type AppUsageQuery = z.output<typeof AppUsageQueryDto.schema>;

const notConfigured = z.object({ configured: z.literal(false) });
const totals = z.object({
  users: z.number(),
  newUsers: z.number(),
  sessions: z.number(),
  seconds: z.number().meta({ description: "time on screen, all users together" }),
});

export const appUsageSchema = z.union([
  z.object({
    configured: z.literal(true),
    days: z.number(),
    totals,
    previous: totals,
    daily: z.array(z.object({ date: z.string(), users: z.number(), sessions: z.number() })),
    pages: z.array(z.object({ name: z.string(), views: z.number(), users: z.number(), seconds: z.number() })),
    features: z.array(z.object({ event: z.string(), label: z.string(), count: z.number(), users: z.number() })),
    versions: z.array(z.object({ version: z.string(), users: z.number() })),
    userTypes: z
      .array(z.object({ type: z.string(), users: z.number() }))
      .nullable()
      .meta({ description: "null: user_type is not registered as a user-scoped custom dimension" }),
  }),
  notConfigured,
]);

export const liveUsageSchema = z.union([
  z.object({
    configured: z.literal(true),
    users: z.number(),
    pages: z.array(z.object({ name: z.string(), users: z.number() })),
  }),
  notConfigured,
]);
