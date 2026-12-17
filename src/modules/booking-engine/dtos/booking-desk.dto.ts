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
