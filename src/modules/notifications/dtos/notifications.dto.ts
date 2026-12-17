import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

const hid = z.string().trim().min(1).max(32).optional().meta({ description: "the property; without it, every property" });

export class HidQueryDto extends BaseDto {
  static override readonly schema = z.object({ hid });
}
export type HidQuery = z.infer<typeof HidQueryDto.schema>;

export class NotificationListQueryDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    category: z.string().trim().max(40).optional(),
    type: z.string().trim().max(60).optional(),
    status: z.enum(["all", "unread", "read"]).default("all"),
    cursor: z.string().trim().max(200).optional().meta({ description: "nextCursor of the page before" }),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  });
}
export type NotificationListQuery = z.infer<typeof NotificationListQueryDto.schema>;

export class ReadAllQueryDto extends BaseDto {
  static override readonly schema = z.object({ hid, category: z.string().trim().max(40).optional() });
}
export type ReadAllQuery = z.infer<typeof ReadAllQueryDto.schema>;

export class NotificationIdParamsDto extends BaseDto {
  static override readonly schema = z.object({ id: z.string().trim().min(1).max(64) });
}

export class NotificationIdsDto extends BaseDto {
  static override readonly schema = z.object({ ids: z.array(z.string().trim().min(1).max(64)).min(1).max(500) });
}
export type NotificationIds = z.infer<typeof NotificationIdsDto.schema>;

const types = z.array(z.string().trim().max(60)).max(50);
export class PreferencesDto extends BaseDto {
  static override readonly schema = z.object({
    inApp: z.object({ mutedTypes: types.optional() }).optional(),
    push: z.object({ enabled: z.boolean().optional(), mutedTypes: types.optional() }).optional(),
  });
}
export type PreferencesBody = z.infer<typeof PreferencesDto.schema>;

const preferences = z.object({
  inApp: z.object({ mutedTypes: z.array(z.string()) }),
  push: z.object({ enabled: z.boolean(), mutedTypes: z.array(z.string()) }),
});

export const notificationSchema = z.object({
  id: z.string(),
  ndid: z.string(),
  hid: z.string().nullable(),
  type: z.string(),
  category: z.string(),
  priority: z.string(),
  title: z.string(),
  body: z.string(),
  icon: z.string().nullable(),
  link: z.string().nullable(),
  actor: z.record(z.string(), z.unknown()).nullable().optional(),
  entity: z.record(z.string(), z.unknown()).nullable().optional(),
  data: z.record(z.string(), z.unknown()),
  count: z.number().meta({ description: "events in the row; for WhatsApp the chat's unread messages" }),
  isRead: z.boolean(),
  createdAt: z.date(),
  lastOccurredAt: z.date(),
});

export const notificationPageSchema = z.object({
  docs: z.array(notificationSchema),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
});
export const unreadCountSchema = z.object({ total: z.number().int(), byCategory: z.record(z.string(), z.number()) });
export const modifiedSchema = z.object({ modified: z.number().int() });
export const preferencesSchema = z.object({ preferences, availableTypes: z.array(z.string()).optional() });
