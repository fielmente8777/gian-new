import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

const locationId = z
  .string()
  .trim()
  .regex(/^accounts\/[^/\s]+\/locations\/[^/\s]+$/, "Not a Google listing id")
  .max(200)
  .meta({ example: "accounts/1234567890/locations/9876543210" });
const reviewId = z
  .string()
  .trim()
  .regex(/^accounts\/[^/\s]+\/locations\/[^/\s]+\/reviews\/[^/\s]+$/, "Not a Google review id")
  .max(400)
  .meta({ example: "accounts/1234567890/locations/9876543210/reviews/AbCdEf" });

export class LocationQueryDto extends BaseDto {
  static override readonly schema = z.object({ locationId });
}
export type LocationInput = z.infer<typeof LocationQueryDto.schema>;

export class ReviewsQueryDto extends BaseDto {
  static override readonly schema = z.object({
    locationId,
    filter: z.enum(["all", "unreplied", "replied", "positive", "negative"]).default("all"),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  });
}
export type ReviewsQuery = z.infer<typeof ReviewsQueryDto.schema>;

export class ReviewIdDto extends BaseDto {
  static override readonly schema = z.object({ reviewId });
}
export type ReviewIdInput = z.infer<typeof ReviewIdDto.schema>;

export class PostReplyDto extends BaseDto {
  static override readonly schema = z.object({
    reviewId,
    text: z.string().trim().min(1, "Write the reply first").max(4000),
  });
}
export type PostReplyBody = z.infer<typeof PostReplyDto.schema>;

export class SettingsDto extends BaseDto {
  static override readonly schema = z.object({
    locationId,
    autoReplyEnabled: z.boolean().optional(),
    autoReplyMinStars: z.number().int().min(1).max(5).optional(),
    autoReplyTone: z.enum(["professional", "friendly", "luxury"]).optional(),
    autoReplySignature: z.string().trim().max(120).optional(),
  });
}
export type SettingsBody = z.infer<typeof SettingsDto.schema>;

export class GoogleAccountParamsDto extends BaseDto {
  static override readonly schema = z.object({
    googleAccountId: z.string().regex(/^\d{1,40}$/, "Not a Google account id"),
  });
}
export type GoogleAccountParams = z.infer<typeof GoogleAccountParamsDto.schema>;

export class CallbackQueryDto extends BaseDto {
  static override readonly schema = z.object({
    code: z.string().max(2000).optional().catch(undefined),
    state: z.string().max(100).optional().catch(undefined),
    error: z.string().max(200).optional().catch(undefined),
  });
}
export type CallbackQuery = z.infer<typeof CallbackQueryDto.schema>;

// ── answers (shown in the API docs) ─────────────────────────────────────────

export const connectUrlSchema = z.object({ url: z.string() });
export const connectionsSchema = z.array(z.object({ googleAccountId: z.string(), googleEmail: z.string().nullable() }));
export const locationsSchema = z.array(
  z.object({
    locationId: z.string(),
    locationName: z.string(),
    googleAccountId: z.string(),
    isVerified: z.boolean(),
    averageRating: z.number().nullable(),
    totalReviewCount: z.number().nullable(),
    lastSyncTime: z.string().nullable(),
  }),
);
export const reviewsSchema = z.object({
  reviews: z.array(
    z.object({
      reviewId: z.string(),
      reviewerDisplayName: z.string(),
      starRating: z.enum(["ONE", "TWO", "THREE", "FOUR", "FIVE"]),
      comment: z.string(),
      createTime: z.string(),
      hasReply: z.boolean(),
      replyComment: z.string().nullable(),
      aiReplyDraft: z.string().nullable(),
      replyStatus: z.enum(["none", "pending_approval", "posted", "auto_posted"]),
    }),
  ),
  total: z.number().int(),
  page: z.number().int(),
  limit: z.number().int(),
  totalPages: z.number().int(),
});
export const settingsSchema = z.object({
  autoReplyEnabled: z.boolean(),
  autoReplyMinStars: z.number().int(),
  autoReplyTone: z.enum(["professional", "friendly", "luxury"]),
  autoReplySignature: z.string(),
});
