import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import type { DeletionList } from "../../client-archive/index.js";

export class DeletionParamsDto extends BaseDto {
  static override readonly schema = z.object({
    deletionId: z.string().trim().min(1).max(100).meta({ description: "`deletionId` of the client.deleted activity line" }),
  });
}
export type DeletionParams = z.infer<typeof DeletionParamsDto.schema>;

export class PurgeArchiveDto extends BaseDto {
  static override readonly schema = z.object({
    confirmName: z.string().trim().min(1, "Type the hotel's name to confirm").max(200),
  });
}
export type PurgeArchiveBody = z.infer<typeof PurgeArchiveDto.schema>;

export class DeletionListQueryDto extends BaseDto {
  static override readonly schema = z.object({
    status: z
      .enum(["stored", "purged", "all"])
      .default("stored")
      .meta({ description: "stored = copies still in the archive; purged = deleted for good" }),
  });
}
export type DeletionListQuery = z.infer<typeof DeletionListQueryDto.schema>;

// ── responses ───────────────────────────────────────────────────────────────

export const deletionListSchema = z.object({
  items: z.array(
    z.object({
      deletionId: z.string().nullable(),
      ndid: z.string(),
      hotelName: z.string().nullable(),
      hotelEmail: z.string().nullable(),
      by: z.string().nullable(),
      reason: z.string().nullable(),
      deletedAt: z.iso.datetime().nullable(),
      total: z.number().int().meta({ description: "records removed from the live collections" }),
      archived: z.number().int().meta({ description: "copies still kept in deleted_client_records" }),
      archivePurgedAt: z.iso.datetime().nullable(),
      archivePurgedBy: z.string().nullable(),
      properties: z.array(
        z.object({
          hid: z.string(),
          name: z.string().nullable(),
          city: z.string().nullable(),
          state: z.string().nullable(),
          country: z.string().nullable(),
        }),
      ),
      collections: z.array(
        z.object({ collection: z.string(), atDeletion: z.number().int(), archived: z.number().int() }),
      ),
    }),
  ),
  totals: z.object({
    deletions: z.number().int(),
    stored: z.number().int(),
    purged: z.number().int(),
    archivedRecords: z.number().int(),
  }),
});

export class DeletionListResponseDto {
  static list({ items, totals }: DeletionList): z.infer<typeof deletionListSchema> {
    return {
      totals,
      items: items.map((item) => ({
        ...item,
        deletedAt: item.deletedAt?.toISOString() ?? null,
        archivePurgedAt: item.archivePurgedAt?.toISOString() ?? null,
      })),
    };
  }
}

export const leftoversSchema = z.object({
  deletionId: z.string(),
  ndid: z.string(),
  hotelName: z.string().nullable(),
  live: z
    .object({
      collections: z.array(z.object({ collection: z.string(), count: z.number().int() })),
      total: z.number().int(),
    })
    .meta({ description: "records still in the live collections under this ndid (should be none)" }),
  archived: z.number().int().meta({ description: "copies kept in deleted_client_records" }),
});

export const purgeResultSchema = z.object({
  removed: z.number().int().meta({ description: "archived copies deleted for good" }),
});
