import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { LIST_SECTION_NAMES } from "../services/content-sections.js";

const hid = z.string().trim().min(1).max(32);
const section = z.enum(LIST_SECTION_NAMES).meta({ description: "faq | events | blogs | offers" });
const key = z.string().regex(/^[a-f0-9]{12}$/, "Unknown item");

/** "" or a link; "www.x.com" becomes "https://www.x.com" */
const link = z
  .string()
  .trim()
  .max(2000)
  .transform((v) => (v && !/^[a-z]+:\/\//i.test(v) ? `https://${v}` : v))
  .pipe(z.union([z.literal(""), z.url({ protocol: /^https?$/, error: "Use a full link, starting with https://" })]));
const shortText = z.string().trim().max(300);

export class SectionParamsDto extends BaseDto {
  static override readonly schema = z.object({ section });
}
export class ItemParamsDto extends BaseDto {
  static override readonly schema = z.object({ section, key });
}
export type ItemParams = z.infer<typeof ItemParamsDto.schema>;

export class ItemBodyDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    item: z.record(z.string(), z.unknown()).meta({
      description:
        "faq {question, answer} · events {title, text, image, date, time, location, bookingUrl} · " +
        "blogs {title, text, image, slug, date} · offers {name, hotel, description, image, validTill, inclusions[], details}",
    }),
  });
}
export type ItemBody = z.infer<typeof ItemBodyDto.schema>;

export class OrderBodyDto extends BaseDto {
  static override readonly schema = z.object({ hid, keys: z.array(key).max(300) });
}
export type OrderBody = z.infer<typeof OrderBodyDto.schema>;

const policy = z.string().max(300_000);
export class PoliciesBodyDto extends BaseDto {
  static override readonly schema = z.object({ hid, privacy: policy.optional(), cancellation: policy.optional(), terms: policy.optional() });
}
export type PoliciesBody = z.infer<typeof PoliciesBodyDto.schema>;

const opt = <T extends z.ZodType>(t: T) => t.optional();
export class ProfileBodyDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    footer: z
      .object({
        address: opt(z.string().trim().max(1000)),
        city: opt(shortText),
        phone: opt(z.string().trim().max(40)),
        whatsapp: opt(z.string().trim().max(40)),
        email: opt(z.union([z.literal(""), z.email("Check the email address").max(200)])),
        aboutText: opt(z.string().trim().max(5000)),
        newsletterText: opt(z.string().trim().max(1000)),
        logo: opt(z.union([z.literal(""), z.url({ protocol: /^https$/, error: "The logo must be an https link" }).max(2000)])),
      })
      .strict()
      .optional(),
    social: z
      .partialRecord(
        z.enum(["facebook", "instagram", "twitter", "youtube", "linkedin", "pinterest", "tripadvisor", "whatsapp", "snapchat", "reddit", "tumblr"]),
        z.object({ url: opt(link), show: opt(z.boolean()) }).strict(),
      )
      .optional(),
    // not always links: website templates keep a Google Place ID, an Instagram feed token or a
    // review link here, so they are saved exactly as typed (never turned into https://...)
    reviews: z
      .object({
        google: opt(z.string().trim().max(2000)),
        tripadvisor: opt(z.string().trim().max(2000)),
        facebook: opt(z.string().trim().max(2000)),
        instagram: opt(z.string().trim().max(2000)),
        write: opt(z.string().trim().max(2000)),
      })
      .strict()
      .optional(),
    // an ID (G-XXXX, GTM-XXXX) or the snippet the tool gives
    tracking: z
      .object({
        tagManager: opt(z.string().trim().max(5000)),
        analytics: opt(z.string().trim().max(5000)),
        searchConsole: opt(z.string().trim().max(5000)),
        pixel: opt(z.string().trim().max(5000)),
        clarity: opt(z.string().trim().max(5000)),
        pagespeed: opt(z.string().trim().max(5000)),
      })
      .strict()
      .optional(),
  });
}
export type ProfileBody = z.infer<typeof ProfileBodyDto.schema>;

/* responses */

export const contentListSchema = z.object({
  section,
  max: z.number(),
  items: z.array(z.object({ key: z.string() }).catchall(z.unknown())),
});
export const policiesSchema = z.object({ privacy: z.string(), cancellation: z.string(), terms: z.string() });
export const profileSchema = z.object({
  footer: z.record(z.string(), z.string()),
  social: z.record(z.string(), z.object({ url: z.string(), show: z.boolean().nullable() })),
  reviews: z.record(z.string(), z.string()),
  tracking: z.record(z.string(), z.string()),
});

export const publicContentSchema = z.object({
  photos: z.object({
    categories: z.array(z.object({ name: z.string(), images: z.array(z.string()), required: z.boolean() })),
    engineBanner: z.string().nullable(),
    rooms: z.array(z.object({ id: z.string(), name: z.string(), type: z.string(), photos: z.array(z.string()) })),
  }),
  faq: z.array(z.record(z.string(), z.unknown())),
  events: z.array(z.record(z.string(), z.unknown())),
  blogs: z.array(z.record(z.string(), z.unknown())),
  offers: z.array(z.record(z.string(), z.unknown())),
  policies: policiesSchema,
  profile: profileSchema,
});
