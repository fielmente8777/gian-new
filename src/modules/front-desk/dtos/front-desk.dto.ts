import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

const hid = z.string().trim().min(1).max(32);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const room = z.string().trim().min(1).max(20);
const block = z.object({ roomNumber: room, reason: z.string().max(200), start: day, end: day });

export class FrontDeskQueryDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    from: day.meta({ description: "stays that check out on or after this day (the first day shown)" }),
  });
}
export type FrontDeskQuery = z.infer<typeof FrontDeskQueryDto.schema>;

export class AddBlockDto extends BaseDto {
  static override readonly schema = z
    .object({ hid, roomNumber: room, first: day, last: day, reason: z.string().trim().min(1, "Give a reason").max(200) })
    .refine((b) => b.first <= b.last, "The last night is before the first");
}
export type AddBlockBody = z.infer<typeof AddBlockDto.schema>;

export class RemoveBlockDto extends BaseDto {
  static override readonly schema = z.object({ hid, block });
}
export type RemoveBlockBody = z.infer<typeof RemoveBlockDto.schema>;

export class MoveBlockDto extends BaseDto {
  static override readonly schema = z.object({ hid, block, toRoom: room, first: day });
}
export type MoveBlockBody = z.infer<typeof MoveBlockDto.schema>;

export class BookingParamsDto extends BaseDto {
  static override readonly schema = z.object({ bookingId: z.string().trim().min(1).max(60) });
}
export type BookingParams = z.infer<typeof BookingParamsDto.schema>;

export class MoveStayDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    fromRoom: room.nullable().meta({ description: "the room the stay leaves; null = it has no room yet" }),
    toRoom: room,
  });
}
export type MoveStayBody = z.infer<typeof MoveStayDto.schema>;

export class ChangeStayDto extends BaseDto {
  static override readonly schema = z
    .object({
      hid,
      checkIn: day,
      checkOut: day.meta({ description: "the morning the guest leaves" }),
      fromRoom: room.nullable().optional().meta({ description: "with toRoom: the room the stay leaves (null = it has no room yet)" }),
      toRoom: room.nullable().optional().meta({ description: "the stay also moves into this room" }),
    })
    .refine((b) => b.checkIn < b.checkOut, "The check-out must be after the check-in");
}
export type ChangeStayBody = z.infer<typeof ChangeStayDto.schema>;

const blockSchema = z.object({ roomNumber: z.string(), reason: z.string(), start: z.string(), end: z.string() });
export const bookingSchema = z.object({
  bookingId: z.string(),
  checkIn: z.string(),
  checkOut: z.string(),
  roomNumbers: z.array(z.string()),
  guest: z.object({ name: z.string().nullable(), phone: z.string().nullable(), email: z.string().nullable() }),
  adults: z.number(),
  children: z.number(),
  booked: z.array(z.object({ roomType: z.string(), qty: z.number() })),
  paymentStatus: z.string().nullable(),
  total: z.number().nullable(),
  paid: z.number().nullable(),
  checkedIn: z.boolean(),
  checkedOut: z.boolean(),
  createdVia: z.string().nullable(),
});
export const frontDeskSchema = z.object({
  rooms: z.array(
    z.object({
      roomType: z.string(),
      name: z.string(),
      typeName: z.string().nullable(),
      units: z.number(),
      roomNumbers: z.array(z.string()),
      blocks: z.array(blockSchema),
    }),
  ),
  bookings: z.array(bookingSchema),
});
export { blockSchema };
