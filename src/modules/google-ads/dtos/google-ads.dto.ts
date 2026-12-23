import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { INSIGHT_VIEWS } from "../types/insights.types.js";

/** Google Ads ids are digits; customer ids may be typed with dashes (123-456-7890). */
export const customerId = z
  .string()
  .trim()
  .transform((v) => v.replace(/-/g, ""))
  .pipe(z.string().regex(/^\d{6,12}$/, "Invalid Google Ads account id"));
export const adsId = z
  .string()
  .trim()
  .regex(/^\d{1,20}$/, "Invalid id");
const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const hid = z.string().trim().min(1).max(32);

export const listQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  search: z.string().trim().max(100).optional(),
  status: z.enum(["active", "enabled", "paused", "all"]).default("active"),
});

export class ListQueryDto extends BaseDto {
  static override readonly schema = listQuery;
}
export type ListQueryValue = z.infer<typeof listQuery>;

export class AccountParamsDto extends BaseDto {
  static override readonly schema = z.object({ accountId: customerId });
}
export class CustomerParamsDto extends BaseDto {
  static override readonly schema = z.object({ customerId });
}
export class CampaignParamsDto extends BaseDto {
  static override readonly schema = z.object({ campaignId: adsId });
}
export class AdGroupParamsDto extends BaseDto {
  static override readonly schema = z.object({ adGroupId: adsId });
}
export class EntityParamsDto extends BaseDto {
  static override readonly schema = z.object({ entityId: adsId });
}
export class ConnectionParamsDto extends BaseDto {
  static override readonly schema = z.object({ connectionId: objectId });
}
export class RunParamsDto extends BaseDto {
  static override readonly schema = z.object({ runId: objectId });
}

export class SummaryQueryDto extends BaseDto {
  static override readonly schema = z.object({
    level: z.enum(["account", "campaign", "adgroup", "ad"]),
    startDate: day,
    endDate: day,
  });
}
export type SummaryQuery = z.infer<typeof SummaryQueryDto.schema>;

export class BreakdownQueryDto extends BaseDto {
  static override readonly schema = z.object({
    level: z.enum(["campaign", "adgroup", "ad"]),
    parentId: adsId,
    startDate: day,
    endDate: day,
  });
}
export type BreakdownQuery = z.infer<typeof BreakdownQueryDto.schema>;

export class InsightsQueryDto extends BaseDto {
  static override readonly schema = z.object({
    view: z.enum(INSIGHT_VIEWS),
    level: z.enum(["account", "campaign", "adgroup"]),
    startDate: day,
    endDate: day,
  });
}
export type InsightsQuery = z.infer<typeof InsightsQueryDto.schema>;

export class ConnectStartDto extends BaseDto {
  static override readonly schema = z.object({
    hid: hid.optional().meta({ description: "the property the accounts are for; the first one when left out" }),
  });
}

export class HotelLinkDto extends BaseDto {
  static override readonly schema = z.object({
    hid: hid.optional(),
    customerIds: z.array(customerId).min(1).max(10),
  });
}
export type HotelLinkBody = z.infer<typeof HotelLinkDto.schema>;

export class SyncDto extends BaseDto {
  static override readonly schema = z.object({
    accountId: customerId.optional().meta({ description: "one account; every linked account when left out" }),
    campaignId: adsId.optional(),
    days: z.coerce.number().int().min(1).max(365).optional(),
  });
}
export type SyncBody = z.infer<typeof SyncDto.schema>;

export class ManageAccessQueryDto extends BaseDto {
  static override readonly schema = z.object({ accountId: customerId });
}

export class SetStatusDto extends BaseDto {
  static override readonly schema = z.object({
    accountId: customerId,
    level: z.enum(["campaign", "adgroup", "ad"]),
    ids: z.array(adsId).min(1).max(50),
    status: z.enum(["ENABLED", "PAUSED"]),
  });
}
export type SetStatusBody = z.infer<typeof SetStatusDto.schema>;

export class SetBudgetDto extends BaseDto {
  static override readonly schema = z.object({
    accountId: customerId,
    campaignId: adsId,
    dailyBudget: z.coerce.number().positive().max(1_000_000),
  });
}
export type SetBudgetBody = z.infer<typeof SetBudgetDto.schema>;

export class LocationsQueryDto extends BaseDto {
  static override readonly schema = z.object({ accountId: customerId, q: z.string().trim().max(60).default("") });
}

export const newCampaign = z.object({
  name: z.string().trim().min(1).max(120),
  dailyBudget: z.coerce.number().positive().max(1_000_000),
  locationIds: z.array(adsId).min(1).max(20),
  languageId: adsId.optional(),
  bidding: z.enum(["clicks", "conversions"]),
  finalUrl: z.url(),
  keywords: z
    .array(z.object({ text: z.string().trim().min(1).max(80), match: z.enum(["BROAD", "PHRASE", "EXACT"]) }))
    .min(1)
    .max(50),
  headlines: z.array(z.string().trim().min(1).max(30)).min(3).max(15),
  descriptions: z.array(z.string().trim().min(1).max(90)).min(2).max(4),
  adGroupName: z.string().trim().max(255).optional(),
});

export class CreateCampaignDto extends BaseDto {
  static override readonly schema = z.object({
    accountId: customerId,
    campaign: newCampaign,
    validateOnly: z.boolean().default(false),
  });
}
export type CreateCampaignBody = z.infer<typeof CreateCampaignDto.schema>;

export class ChangesQueryDto extends BaseDto {
  static override readonly schema = z.object({
    accountId: customerId.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  });
}

export class OAuthCallbackQueryDto extends BaseDto {
  static override readonly schema = z.object({
    code: z.string().max(2_000).optional(),
    state: z.string().max(200).optional(),
    error: z.string().max(200).optional(),
  });
}

const loose = (description: string) => z.looseObject({}).meta({ description });
export const statusSchema = loose("configured, accounts (linked), connections (the hotel's own Google sign-ins)");
export const listSchema = z
  .array(z.looseObject({}))
  .meta({ description: "one page of items; `meta` has page, limit, total, hasMore" });
export const runSchema = loose("a sync run: id, status queued|running|done|failed, counts, error");
export const objectSchema = loose("see the summary");
