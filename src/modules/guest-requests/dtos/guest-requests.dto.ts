import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { GRM_SERVICES } from "../domain/service-catalog.js";
import { REQUEST_STATUSES } from "../types/guest-requests.types.js";

const id = (description: string, max = 32) => z.string().trim().min(1).max(max).meta({ description });
const hid = id("the property");
const status = z.enum(REQUEST_STATUSES);

/** The guest site's login, from the room QR (ndid + hid in the link). */
export class GuestLoginDto extends BaseDto {
  static override readonly schema = z
    .object({
      ndid: id("the hotel account (a UUID), from the QR link", 64),
      hid,
      reference: z.string().trim().min(1).max(40).meta({ description: "room number (\"101\") or booking id (\"B…\")" }),
      name: z.string().trim().min(1).max(80),
      phone: z.string().trim().regex(/^\+?[0-9 ()-]{6,20}$/, "Enter a valid phone number"),
    })
    .strict();
}

export class NewGuestRequestDto extends BaseDto {
  static override readonly schema = z
    .object({
      items: z
        .array(z.object({ item: z.string().trim().min(1).max(100), quantity: z.number().int().min(1).max(50) }).strict())
        .max(30)
        .default([]),
      specialRequest: z.string().trim().max(1000).default(""),
    })
    .strict();
}

export class NewEmergencyDto extends BaseDto {
  static override readonly schema = z
    .object({
      latitude: z.number().min(-90).max(90).optional(),
      longitude: z.number().min(-180).max(180).optional(),
      message: z.string().trim().max(500).optional().meta({ description: "when the guest doesn't share their location" }),
    })
    .strict()
    .refine((b) => (b.latitude === undefined) === (b.longitude === undefined), "Send both latitude and longitude, or neither");
}

export class StaffRequestsQueryDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    status: status.optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  });
}

export class RequestIdParamsDto extends BaseDto {
  static override readonly schema = z.object({ requestId: z.string().trim().min(1).max(64) });
}

export class SetStatusDto extends BaseDto {
  static override readonly schema = z.object({ hid, status }).strict();
}

export class EmergenciesQueryDto extends BaseDto {
  static override readonly schema = z.object({ hid, limit: z.coerce.number().int().min(1).max(200).default(50) });
}

export class FeedbackDto extends BaseDto {
  static override readonly schema = z
    .object({
      rating: z.number().int().min(1).max(5).meta({ description: "the stay, 1 (terrible) to 5 (awesome)" }),
      comment: z.string().max(2000).default(""),
      suggestion: z.string().max(2000).default("").meta({ description: "how the guest site could be better" }),
    })
    .strict();
}

export class FeedbackQueryDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  });
}

export class SetupQueryDto extends BaseDto {
  static override readonly schema = z.object({ hid });
}

const switchable = GRM_SERVICES.filter((s) => !s.fixed).map((s) => s.key) as [string, ...string[]];

export class SetupChangesDto extends BaseDto {
  static override readonly schema = z
    .object({
      hid,
      services: z.partialRecord(z.enum(switchable), z.boolean()).optional().meta({ description: "service key -> offered; keys not sent stay as they are" }),
      wifi: z
        .object({ name: z.string().trim().max(64).default(""), password: z.string().trim().max(64).default("") })
        .strict()
        .optional()
        .meta({ description: "shown to logged-in guests when Wi-Fi is offered" }),
    })
    .strict();
}
