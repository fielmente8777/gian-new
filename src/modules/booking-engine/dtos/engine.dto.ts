import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

const ndid = z.string().trim().min(1).max(64).meta({ description: "the hotel account (engine link ?id=)" });
const hid = z.string().trim().min(1).max(32).meta({ description: "the property (engine link ?hid=)" });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const ref = z.string().regex(/^B\d{13}$/, "Invalid booking reference");
const guests = z.object({
  adults: z.number().int().min(1).max(20),
  children: z.number().int().min(0).max(10),
  childAges: z.array(z.number().int().min(0).max(17).nullable()).max(10),
  infants: z.number().int().min(0).max(5),
});

export class AccountQueryDto extends BaseDto {
  static override readonly schema = z.object({ ndid });
}
export class PropertyQueryDto extends BaseDto {
  static override readonly schema = z.object({ ndid, hid });
}
export type PropertyQuery = z.infer<typeof PropertyQueryDto.schema>;

/** Guest login: a hotel's (ndid + hid) or Eazotel-wide (ndid=all, no hid). */
export class GuestQueryDto extends BaseDto {
  static override readonly schema = z.object({ ndid, hid: hid.optional() });
}
export class SearchQueryDto extends BaseDto {
  static override readonly schema = z.object({ q: z.string().trim().max(60).default("") });
}

export class CalendarQueryDto extends BaseDto {
  static override readonly schema = z.object({ ndid, hid, from: date, to: date });
}
export class AvailabilityQueryDto extends BaseDto {
  static override readonly schema = z.object({
    ndid,
    hid,
    checkIn: date,
    checkOut: date,
    rooms: z.string().max(200).meta({ description: "guests per room: adults-childAges(dot separated)-infants, rooms joined by _" }),
  });
}

export class QuoteBodyDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    checkIn: date,
    checkOut: date,
    rooms: z.array(guests).min(1).max(10),
    selections: z.array(z.object({ roomTypeId: z.string().max(10), ratePlanId: z.string().max(40), qty: z.number().int().min(0).max(20) })).max(20),
    extras: z.array(z.string().max(40)).max(20).default([]),
    promoCode: z.string().trim().max(30).optional(),
  });
}

export class CreateBookingBodyDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    quoteToken: z.string().min(20).max(100),
    paymentOption: z.enum(["full", "part", "hotel"]),
    guest: z.object({
      fullName: z.string().trim().min(2).max(120),
      email: z.string().trim().max(200),
      phone: z.string().trim().max(30),
      otherGuests: z.array(z.string().max(120)).max(20).default([]),
      arrivalTime: z.string().max(20).optional(),
      specialRequests: z.string().max(500).optional(),
      companyName: z.string().max(120).optional(),
      gstNumber: z.string().max(15).optional(),
      extraDetails: z.record(z.string().max(40), z.string().max(80)).optional(),
    }),
  });
}

export class RefParamsDto extends BaseDto {
  static override readonly schema = z.object({ ref });
}
export class TokenQueryDto extends BaseDto {
  static override readonly schema = z.object({ ndid, token: z.string().min(20).max(100) });
}

export class PhoneBodyDto extends BaseDto {
  static override readonly schema = z.object({ phone: z.string().trim().min(10).max(30) });
}
export class VerifyBodyDto extends BaseDto {
  static override readonly schema = z.object({ phone: z.string().trim().min(10).max(30), code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code") });
}
export class RegisterBodyDto extends BaseDto {
  static override readonly schema = z.object({
    fullName: z.string().trim().min(2).max(120),
    email: z.string().trim().max(200),
    phone: z.string().trim().min(10).max(30),
    marketing: z.boolean().default(false),
  });
}
export class CancelBodyDto extends BaseDto {
  static override readonly schema = z.object({ code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code"), reason: z.string().max(300).optional() });
}

export class EnquiryBodyDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    type: z.enum(["corporate", "group", "wedding", "other"]),
    fullName: z.string().trim().min(2).max(120),
    email: z.email().max(200),
    phone: z.string().trim().min(10).max(30),
    company: z.string().trim().max(120).optional(),
    dates: z.string().trim().min(1).max(80),
    roomsGuests: z.string().trim().min(1).max(80),
    requirements: z.string().trim().max(1000).optional(),
  });
}
