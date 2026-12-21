import { clientStateQuery } from "./admin-client-states.dto.js";
import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { adsIdSchema, customerIdSchema, listQuerySchema, newCampaign } from "../../google-ads/index.js";

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const googleAccountId = z
  .string()
  .trim()
  .regex(/^\d{5,40}$/, "Invalid Google account id");
const ndid = z.string().trim().min(1).max(64);

export class GoogleAdsAccountsQueryDto extends BaseDto {
  static override readonly schema = z.object({
    search: z.string().trim().max(100).optional(),
    filter: z.enum(["all", "linked", "unlinked", "problems"]).default("all"),
    page: z.coerce.number().int().min(1).max(1_000).default(1),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    state: clientStateQuery.meta({ description: "only accounts linked to a client in this subscription state" }),
  });
}
export type GoogleAdsAccountsQuery = z.infer<typeof GoogleAdsAccountsQueryDto.schema>;

export class GoogleAnalyticsListQueryDto extends BaseDto {
  static override readonly schema = z.object({
    search: z.string().trim().max(100).optional(),
    state: clientStateQuery,
  });
}
export type GoogleAnalyticsListQuery = z.infer<typeof GoogleAnalyticsListQueryDto.schema>;

/** One connection of that list, and the days to report on. */
export class GoogleAnalyticsPropertyParamsDto extends BaseDto {
  static override readonly schema = z.object({
    ndid: z.string().trim().min(1).max(64),
    hid: z.string().trim().min(1).max(32),
  });
}
export type GoogleAnalyticsPropertyParams = z.infer<typeof GoogleAnalyticsPropertyParamsDto.schema>;

const reportDay = z.iso.date("Use YYYY-MM-DD");
export class GoogleAnalyticsReportQueryDto extends BaseDto {
  static override readonly schema = z
    .object({ startDate: reportDay, endDate: reportDay })
    .refine((v) => v.startDate <= v.endDate, { message: "The start must be before the end", path: ["startDate"] })
    .refine((v) => Date.parse(v.endDate) - Date.parse(v.startDate) <= 366 * 86_400_000, {
      message: "At most a year at a time",
      path: ["startDate"],
    });
}
export type GoogleAnalyticsReportQuery = z.infer<typeof GoogleAnalyticsReportQueryDto.schema>;

export class GoogleAdsCustomerParamsDto extends BaseDto {
  static override readonly schema = z.object({ customerId: customerIdSchema });
}
export class GoogleAdsConnectionParamsDto extends BaseDto {
  static override readonly schema = z.object({ connectionId: objectId });
}
export class GoogleAdsRunParamsDto extends BaseDto {
  static override readonly schema = z.object({ runId: objectId });
}
export class GoogleAdsLegacyParamsDto extends BaseDto {
  static override readonly schema = z.object({ googleAccountId });
}
export class GoogleAdsLegacyHotelParamsDto extends BaseDto {
  static override readonly schema = z.object({ googleAccountId, ndid });
}
export class GoogleAdsOldCopyParamsDto extends BaseDto {
  static override readonly schema = z.object({ ndid, customerId: customerIdSchema });
}
export class GoogleAdsCampaignParamsDto extends BaseDto {
  static override readonly schema = z.object({ customerId: customerIdSchema, campaignId: adsIdSchema });
}
export class GoogleAdsLeadFormParamsDto extends BaseDto {
  static override readonly schema = z.object({ customerId: customerIdSchema, assetId: adsIdSchema });
}

export class GoogleAdsLinkDto extends BaseDto {
  static override readonly schema = z.object({
    ndid: ndid.meta({ description: "the client" }),
    hid: z.string().trim().min(1).max(32).meta({ description: "one of its properties" }),
  });
}
export type GoogleAdsLinkBody = z.infer<typeof GoogleAdsLinkDto.schema>;

export class GoogleAdsSyncDto extends BaseDto {
  static override readonly schema = z.object({ days: z.coerce.number().int().min(1).max(365).optional() });
}

export class GoogleAdsPerformanceQueryDto extends BaseDto {
  static override readonly schema = listQuerySchema.extend({
    startDate: day,
    endDate: day,
    limit: z.coerce.number().int().min(1).max(200).default(25),
  });
}
export type GoogleAdsPerformanceQuery = z.infer<typeof GoogleAdsPerformanceQueryDto.schema>;

export class GoogleAdsStatusDto extends BaseDto {
  static override readonly schema = z.object({
    level: z.enum(["campaign", "adgroup", "ad"]),
    ids: z.array(adsIdSchema).min(1).max(50),
    status: z.enum(["ENABLED", "PAUSED"]),
  });
}
export type GoogleAdsStatusBody = z.infer<typeof GoogleAdsStatusDto.schema>;

export class GoogleAdsBudgetDto extends BaseDto {
  static override readonly schema = z.object({
    campaignId: adsIdSchema,
    dailyBudget: z.coerce.number().positive().max(1_000_000),
  });
}
export type GoogleAdsBudgetBody = z.infer<typeof GoogleAdsBudgetDto.schema>;

export class GoogleAdsLocationsQueryDto extends BaseDto {
  static override readonly schema = z.object({ q: z.string().trim().max(60).default("") });
}

export class GoogleAdsCreateCampaignDto extends BaseDto {
  static override readonly schema = z.object({ campaign: newCampaign, validateOnly: z.boolean().default(false) });
}
export type GoogleAdsCreateCampaignBody = z.infer<typeof GoogleAdsCreateCampaignDto.schema>;

export class GoogleAdsChangesQueryDto extends BaseDto {
  static override readonly schema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) });
}

const loose = (description: string) => z.looseObject({}).meta({ description });
export const googleAdsOverviewSchema = loose(
  "configured, leadWebhookConfigured, accessProblem, connections, legacyLogins, counts",
);
export const googleAdsObjectSchema = loose("see the summary");
export const googleAdsListSchema = z
  .array(z.looseObject({}))
  .meta({ description: "one page; `meta` has page, limit, total, hasMore" });
