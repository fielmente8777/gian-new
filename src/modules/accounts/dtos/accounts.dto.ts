import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

const text = (max: number) => z.string().trim().min(1, "Required").max(max);
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => value || null);

export class CreateAccountDto extends BaseDto {
  static override readonly schema = z.object({
    hotelName: text(120).meta({ example: "Hotel Radiance Courtyard" }),
    hotelEmail: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address")),
    hotelPhone: text(30).meta({ example: "+919876543210" }),
    category: z.string().trim().max(60).default("hotel"),
    city: text(80),
    state: text(80),
    country: text(80),
    pinCode: optional(20),
    currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).default("INR"),
    logo: z.url().optional().transform((value) => value ?? null),
    description: optional(2000).meta({ description: "the hotel's description (profile; nexon wrote \"Best Hotel\")" }),
    starRating: optional(10),
    website: optional(500).meta({ description: "the hotel's current website, if any" }),
    address: optional(300).meta({ description: "street address (kept in the onboarding record)" }),
  });
}
export type CreateAccountBody = z.infer<typeof CreateAccountDto.schema>;

export class CreatePropertyDto extends BaseDto {
  static override readonly schema = z.object({
    name: text(120).meta({ description: "the location's name, shown in the dashboards" }),
    city: text(80),
    state: optional(80),
    country: text(80),
    pinCode: optional(20),
    phone: optional(30).meta({ description: "its reservation phone, with the country code; shown on its website" }),
    email: z
      .union([z.literal(""), z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address"))])
      .optional()
      .transform((value) => value || null)
      .meta({ description: "its contact email; shown on its website" }),
    category: optional(60).meta({ description: "the type of business of this location, e.g. Resort" }),
    address: optional(300).meta({ description: "street address; shown on its website" }),
  });
}
export type CreatePropertyBody = z.infer<typeof CreatePropertyDto.schema>;

export const accountSchema = z.object({
  ndid: z.string(),
  hid: z.string(),
  domain: z.string(),
  links: z.object({ website: z.string().nullable(), engine: z.string().nullable() }),
  created: z.boolean().meta({ description: "false: the account was already set up; nothing new was made" }),
  steps: z.array(z.string()).meta({ description: "the parts set up by this call" }),
});

export const propertySchema = z.object({ ndid: z.string(), hid: z.string(), name: z.string() });
