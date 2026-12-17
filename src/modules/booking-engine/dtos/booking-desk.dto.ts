import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { MAX_NIGHT_PRICE } from "../domain/rate-calendar.js";

const hid = z.string().trim().min(1).max(32).meta({ description: "the property" });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const slot = z.string().regex(/^\d{1,2}$/, "Use the room type number").meta({ description: "room type slot (\"1\".. \"12\"), as in the calendar" });
const httpsUrl = z.string().trim().max(1000).regex(/^https:\/\/\S+$/, "Use an https:// link");

export class DeskQueryDto extends BaseDto {
  static override readonly schema = z.object({ hid });
}

export class CalendarQueryDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    from: date.optional().meta({ description: "first night (default today in India)" }),
    days: z.coerce.number().int().min(1).max(62).default(14),
  });
}

/** One room type's change: dated values, or one value over a date range. */
const change = (value: z.ZodNumber) =>
  z
    .object({
      slot,
      values: z.record(date, value).optional().meta({ description: "{ \"2026-12-24\": 4500, … }" }),
      range: z
        .object({
          from: date,
          to: date.meta({ description: "last night changed (included)" }),
          weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional().meta({ description: "only these days, 0 = Sunday … 6 = Saturday" }),
          value,
        })
        .strict()
        .optional(),
    })
    .strict()
    .refine((c) => c.values || c.range, "Send values or a range");

export class PricesBodyDto extends BaseDto {
  static override readonly schema = z
    .object({ hid, changes: z.array(change(z.number().int().min(0).max(MAX_NIGHT_PRICE).meta({ description: "whole rupees" }))).min(1).max(12) })
    .strict();
}

export class InventoryBodyDto extends BaseDto {
  static override readonly schema = z
    .object({ hid, changes: z.array(change(z.number().int().min(0).max(999).meta({ description: "rooms left that night" }))).min(1).max(12) })
    .strict();
}

export class BookingListQueryDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    status: z.enum(["pending", "part_paid", "paid", "pay_at_hotel", "cancelled"]).optional(),
    from: date.optional().meta({ description: "stays with a night on or after this date" }),
    to: date.optional().meta({ description: "stays with a night on or before this date" }),
    ref: z.string().trim().max(40).optional().meta({ description: "booking id (B…)" }),
    slot: slot.optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  });
}

export class BookingRefParamsDto extends BaseDto {
  static override readonly schema = z.object({ ref: z.string().trim().min(1).max(40) });
}

export class PackageParamsDto extends BaseDto {
  static override readonly schema = z.object({ id: z.string().trim().regex(/^[A-Z]+\d{8,20}$/, "Invalid package id") });
}

const packageBase = {
  hid,
  name: z.string().trim().min(1, "Give it a name").max(120),
  description: z.string().trim().max(2000).default(""),
  price: z.number().int().min(0).max(MAX_NIGHT_PRICE).meta({ description: "whole rupees" }),
  images: z.array(httpsUrl).max(8).default([]),
  validFrom: date,
  validTo: date,
};

export class MealPlanBodyDto extends BaseDto {
  static override readonly schema = z
    .object({ ...packageBase, perRoom: z.boolean().default(false).meta({ description: "price per room (true) or per guest (false)" }) })
    .strict();
}

export class HolidayPackageBodyDto extends BaseDto {
  static override readonly schema = z
    .object({
      ...packageBase,
      inclusions: z.string().trim().max(4000).default(""),
      itinerary: z.string().trim().max(8000).default(""),
      guests: z.string().trim().max(120).default("").meta({ description: "who it is for, e.g. \"2 adults\"" }),
      days: z.number().int().min(1).max(60),
      nights: z.number().int().min(0).max(60),
      roomSlot: slot,
    })
    .strict();
}

export class PaymentsQueryDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    skip: z.coerce.number().int().min(0).max(100_000).default(0),
    count: z.coerce.number().int().min(1).max(100).default(25),
  });
}

export class PaymentParamsDto extends BaseDto {
  static override readonly schema = z.object({ id: z.string().regex(/^(pay|order)_[A-Za-z0-9]{6,40}$/, "Use a Razorpay payment (pay_…) or order (order_…) id") });
}

const money = z.number().min(0).max(100_000_000);
const text = (max: number) => z.string().trim().max(max).default("");

/** A booking the hotel records itself (Reservation desk "New booking", a lead's "Convert to booking"). */
export class CreateBookingBodyDto extends BaseDto {
  static override readonly schema = z
    .object({
      hid,
      guest: z
        .object({
          name: z.string().trim().min(1, "Give the guest's name").max(120),
          phone: text(30),
          email: z.union([z.literal(""), z.string().trim().email("Use a valid email").max(160)]).default(""),
          address: text(400),
          city: text(80),
          country: text(80),
        })
        .strict(),
      checkIn: date,
      checkOut: date.meta({ description: "the morning the guest leaves" }),
      adults: z.number().int().min(1).max(100),
      children: z.number().int().min(0).max(100).default(0),
      room: z
        .object({ slot, qty: z.number().int().min(1).max(50) })
        .strict()
        .nullable()
        .default(null)
        .meta({ description: "the booked room type; null = no room yet (hotels without rooms set up)" }),
      price: z
        .object({ principal: money, tax: money, total: money.nullable(), discount: money.default(0) })
        .strict()
        .meta({ description: "whole rupees; total null = not priced yet" }),
      payment: z
        .object({
          status: z.enum(["PENDING", "PAY_AT_HOTEL", "ADVANCED", "SUCCESS"]),
          mode: text(40),
          amountPaid: money.default(0).meta({ description: "received so far (whole rupees)" }),
        })
        .strict(),
      specialRequest: text(2000),
      createdVia: z.enum(["lead", "reservation_desk"]),
      createdByName: text(120),
      leadId: z.string().regex(/^[a-f0-9]{24}$/i).optional().meta({ description: "the lead it is for (ContactUs _id)" }),
      guestId: z.string().trim().max(80).optional().meta({ description: "or nexon's guest_id of that lead" }),
    })
    .strict()
    .refine((b) => b.checkIn < b.checkOut, "The check-out must be after the check-in")
    .refine((b) => b.payment.status !== "ADVANCED" || b.payment.amountPaid > 0, "Enter the advance received");
}
export type CreateBookingBody = z.infer<typeof CreateBookingBodyDto.schema>;
