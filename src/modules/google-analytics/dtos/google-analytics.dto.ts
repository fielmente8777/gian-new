import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

const hid = z.string().trim().min(1).max(32).meta({ description: "the property", example: "11111111" });

/** A date as Google takes it. The dashboard sends "" for "not chosen". */
const date = (fallback: string) =>
  z.preprocess(
    (value) => (value === "" ? undefined : value),
    z
      .string()
      .regex(/^(\d{4}-\d{2}-\d{2}|today|yesterday|\d{1,4}daysAgo)$/, "Use YYYY-MM-DD, today, yesterday or 30daysAgo")
      .default(fallback),
  );

export class HidDto extends BaseDto {
  static override readonly schema = z.object({ hid });
}
export type HidInput = z.infer<typeof HidDto.schema>;

export class ReportQueryDto extends BaseDto {
  static override readonly schema = z.object({ hid, startDate: date("30daysAgo"), endDate: date("today") });
}
export type ReportQuery = z.infer<typeof ReportQueryDto.schema>;

export class ChoosePropertyDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    propertyId: z
      .string()
      .regex(/^\d{1,20}$/, "Not an Analytics property id")
      .meta({ example: "412345678" }),
  });
}
export type ChoosePropertyBody = z.infer<typeof ChoosePropertyDto.schema>;

export class SearchConsoleDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    domain: z.string().trim().min(3).max(253).meta({ example: "www.yourhotel.com" }),
    type: z.enum(["domain", "url_prefix"]).default("domain"),
  });
}
export type SearchConsoleBody = z.infer<typeof SearchConsoleDto.schema>;

/** What Google adds to the redirect. */
export class CallbackQueryDto extends BaseDto {
  static override readonly schema = z.object({
    code: z.string().max(2000).optional().catch(undefined),
    state: z.string().max(100).optional().catch(undefined),
    error: z.string().max(200).optional().catch(undefined),
  });
}
export type CallbackQuery = z.infer<typeof CallbackQueryDto.schema>;

// ── answers (shown in the API docs) ─────────────────────────────────────────

const count = z.number().int();

export const connectionSchema = z.object({
  connected: z.boolean(),
  email: z.string().nullable().meta({ description: "the Google account the numbers are read with" }),
  propertyId: z.string().nullable().meta({ description: "the Google Analytics 4 property" }),
});

export const connectUrlSchema = z.object({
  url: z.string().meta({ description: "Google's sign-in page: open it in a small window" }),
});

export const propertiesSchema = z.object({
  email: z.string(),
  properties: z.array(z.object({ propertyId: z.string(), name: z.string(), account: z.string() })),
});

export const overviewSchema = z.object({
  email: z.string(),
  activePropertyId: z.string(),
  website: z
    .string()
    .nullable()
    .meta({ description: "the site this property is about (Search Console site, else the busiest address)", example: "yourhotel.com" }),
  chartData: z.array(
    z.object({
      date: z.string().meta({ example: "2026-12-10" }),
      users: count,
      newUsers: count,
      sessions: count,
      pageViews: count,
      eventCount: count,
      avgSessionDuration: z.number().meta({ description: "seconds" }),
      bounceRate: z.number().meta({ description: "0 to 1" }),
    }),
  ),
});

export const trafficSourcesSchema = z.object({
  channels: z.array(z.object({ channel: z.string(), sessions: count, users: count })),
  sources: z.array(z.object({ source: z.string(), medium: z.string(), sessions: count, users: count })),
});

export const pagesSchema = z.object({
  topPages: z.array(
    z.object({
      pageName: z.string(),
      pagePath: z.string(),
      fullUrl: z.string(),
      views: count,
      users: count,
      bounceRate: z.number(),
      avgDuration: z.number(),
    }),
  ),
});

export const conversionsSchema = z.object({
  events: z.array(z.object({ eventName: z.string(), eventCount: count, users: count })),
  conversions: z.array(z.object({ eventName: z.string(), conversions: z.number(), users: count })),
  guestActions: z
    .object({ whatsapp: count, call: count, form: count })
    .meta({ description: "events whose name says the guest messaged, called or filled in a form" }),
});

const named = z.array(z.object({ name: z.string(), value: count }));

export const devicesSchema = z.object({
  devices: z.array(z.object({ name: z.string(), value: count, sessions: count })),
  browsers: named,
  operatingSystems: named,
});

export const geoSchema = z.object({
  countries: z.array(z.object({ country: z.string(), countryCode: z.string(), users: count })),
  cities: z.array(z.object({ country: z.string(), city: z.string(), users: count })),
});

export const searchConsoleSchema = z.object({
  configured: z.boolean(),
  siteUrl: z.string().nullable().meta({ example: "sc-domain:yourhotel.com" }),
  type: z.enum(["domain", "url_prefix"]).nullable(),
  domain: z.string().nullable(),
});

export const searchQueriesSchema = z.object({
  siteUrl: z.string(),
  queries: z.array(
    z.object({
      keyword: z.string(),
      clicks: z.number(),
      impressions: z.number(),
      ctr: z.number().meta({ description: "0 to 1" }),
      position: z.number().meta({ description: "average place in Google's results" }),
    }),
  ),
});
