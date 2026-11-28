import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import {
  ADMIN_AUDIT_ACTIONS,
  type AdminAuditDetail,
  type AdminAuditEntry,
  type AdminAuditPage,
} from "../types/admin.types.js";

export class AdminAuditQueryDto extends BaseDto {
  static override readonly schema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    before: z
      .string()
      .regex(/^[a-f\d]{24}$/i, "Invalid cursor")
      .optional()
      .meta({ description: "`nextCursor` from the previous page" }),
    action: z.enum(ADMIN_AUDIT_ACTIONS).optional(),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(254)
      .optional()
      .meta({ description: "only entries where this person acted or was acted on" }),
  });
}
export type AdminAuditQueryParams = z.infer<typeof AdminAuditQueryDto.schema>;

export class AdminAuditEntryParamsDto extends BaseDto {
  static override readonly schema = z.object({
    id: z.string().regex(/^[a-f\d]{24}$/i, "Invalid activity id"),
  });
}
export type AdminAuditEntryParams = z.infer<typeof AdminAuditEntryParamsDto.schema>;

// ── responses ───────────────────────────────────────────────────────────────

const auditEntrySchema = z.object({
  id: z.string(),
  action: z.enum(ADMIN_AUDIT_ACTIONS),
  actorEmail: z.string().nullable(),
  targetId: z.string().nullable(),
  targetEmail: z.string().nullable(),
  changes: z.record(z.string(), z.object({ from: z.unknown(), to: z.unknown() })).nullable(),
  details: z.record(z.string(), z.unknown()).nullable(),
  ip: z.string().nullable(),
  at: z.iso.datetime(),
});

export const auditPageSchema = z.object({
  items: z.array(auditEntrySchema),
  nextCursor: z.string().nullable().meta({ description: "send as `before` for older entries; null at the end" }),
});

const auditClientSchema = z.object({
  ndid: z.string(),
  status: z.enum(["live", "deleted", "unknown"]).meta({
    description: "live = exists today; deleted = found in the deletion archive; unknown = only what the line recorded",
  }),
  hotelName: z.string().nullable(),
  hotelEmail: z.string().nullable(),
  properties: z.array(
    z.object({
      hid: z.string(),
      name: z.string().nullable(),
      city: z.string().nullable(),
      state: z.string().nullable(),
      country: z.string().nullable(),
    }),
  ),
  deletion: z
    .object({
      deletionId: z.string().nullable(),
      deletedAt: z.iso.datetime().nullable(),
      by: z.string().nullable(),
      reason: z.string().nullable(),
      total: z.number().int().meta({ description: "records removed from the live collections and copied to the archive" }),
      archived: z.number().int().meta({ description: "copies still kept in deleted_client_records; 0 once purged" }),
      archivePurgedAt: z.iso.datetime().nullable(),
      archivePurgedBy: z.string().nullable(),
    })
    .nullable(),
});

export const auditDetailSchema = z.object({
  entry: auditEntrySchema,
  client: auditClientSchema.nullable().meta({ description: "null when the line isn't about a client" }),
});

export class AuditResponseDto {
  static page({ items, nextCursor }: AdminAuditPage): z.infer<typeof auditPageSchema> {
    return { items: items.map((entry) => AuditResponseDto.entry(entry)), nextCursor };
  }

  static detail({ entry, client }: AdminAuditDetail): z.infer<typeof auditDetailSchema> {
    return {
      entry: AuditResponseDto.entry(entry),
      client: client && {
        ...client,
        deletion: client.deletion && {
          ...client.deletion,
          deletedAt: client.deletion.deletedAt?.toISOString() ?? null,
          archivePurgedAt: client.deletion.archivePurgedAt?.toISOString() ?? null,
        },
      },
    };
  }

  private static entry(entry: AdminAuditEntry): z.infer<typeof auditEntrySchema> {
    return {
      id: entry.id,
      action: entry.action,
      actorEmail: entry.actorEmail,
      targetId: entry.targetId,
      targetEmail: entry.targetEmail,
      changes: entry.changes,
      details: entry.details,
      ip: entry.ip,
      at: entry.at.toISOString(),
    };
  }
}
