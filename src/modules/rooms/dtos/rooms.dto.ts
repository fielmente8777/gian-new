import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { MAX_ROOM_PHOTOS, ROOM_SLOTS } from "../constants/room-catalog.js";

const hid = z.string().trim().min(1).max(32);
const fields = {
  name: z.string().trim().min(1, "Give the room a name").max(120),
  subheading: z.string().trim().max(200),
  description: z.string().trim().max(5000),
  adults: z.coerce.number().int().min(1).max(50),
  children: z.coerce.number().int().min(0).max(50),
  units: z.coerce.number().int().min(1, "At least 1 room").max(500).meta({ description: "how many rooms of this type" }),
  price: z.coerce.number().int().min(1, "Enter the price per night").max(10_000_000).meta({ description: "base price per night, rupees" }),
  photos: z
    .array(z.url({ protocol: /^https$/, error: "Photos must be https links" }).max(2000))
    .max(MAX_ROOM_PHOTOS, `At most ${MAX_ROOM_PHOTOS} photos per room`)
    .meta({ description: `in order; the first is the cover; at most ${MAX_ROOM_PHOTOS}` }),
  amenities: z
    .array(z.string().trim().min(1).max(80))
    .max(150)
    .transform((names) => names.filter((n, i) => names.findIndex((m) => m.toLowerCase() === n.toLowerCase()) === i))
    .meta({ description: "amenity names, any text; names matching the catalog also show on the live engine" }),
  slot: z
    .enum(Object.keys(ROOM_SLOTS) as [string, ...string[]])
    .meta({ description: "room type \"1\"..\"12\" (see GET /rooms/catalog roomTypes)" }),
  tag: z.string().trim().max(60),
  typeName: z
    .string()
    .trim()
    .max(40)
    .transform((v) => v || null)
    .nullable()
    .meta({ description: "own room type name (\"Other\"); empty or null = the standard name of the slot" }),
};

export class HidQueryDto extends BaseDto {
  static override readonly schema = z.object({ hid });
}

export class RoomParamsDto extends BaseDto {
  static override readonly schema = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i, "Invalid room id") });
}
export type RoomParams = z.infer<typeof RoomParamsDto.schema>;

export class CreateRoomDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    ...fields,
    slot: fields.slot.optional(),
    typeName: fields.typeName.optional(),
    subheading: fields.subheading.default(""),
    description: fields.description.default(""),
    adults: fields.adults.default(2),
    children: fields.children.default(0),
    units: fields.units.default(1),
    photos: fields.photos.default([]),
    amenities: fields.amenities.default([]),
    tag: fields.tag.default(""),
  });
}
export type CreateRoomBody = z.infer<typeof CreateRoomDto.schema>;

export class UpdateRoomDto extends BaseDto {
  static override readonly schema = z
    .object({
      hid,
      slot: fields.slot.optional(),
      typeName: fields.typeName.optional(),
      name: fields.name.optional(),
      subheading: fields.subheading.optional(),
      description: fields.description.optional(),
      adults: fields.adults.optional(),
      children: fields.children.optional(),
      units: fields.units.optional(),
      price: fields.price.optional(),
      photos: fields.photos.optional(),
      amenities: fields.amenities.optional(),
      tag: fields.tag.optional(),
    })
    .refine((b) => Object.keys(b).some((k) => k !== "hid" && b[k as keyof typeof b] !== undefined), "Send at least one change");
}
export type UpdateRoomBody = z.infer<typeof UpdateRoomDto.schema>;

export const roomSchema = z.object({
  id: z.string(),
  hid: z.string(),
  slot: z.string().meta({ description: "room type slot 1..12 the live engine uses" }),
  typeName: z.string().nullable().meta({ description: "own room type name, or null for the slot's standard name" }),
  name: z.string(),
  subheading: z.string(),
  description: z.string(),
  adults: z.number().int(),
  children: z.number().int(),
  units: z.number().int(),
  roomNumbers: z.array(z.string()),
  price: z.number(),
  weekendPricing: z.object({ enabled: z.boolean(), weekday: z.number().nullable(), weekend: z.number().nullable() }),
  photos: z.array(z.string()),
  amenities: z.array(z.string()),
  tag: z.string(),
  createdAt: z.string().meta({ description: "when the room was added (older rooms: from the record id)" }),
  createdBy: z.string().nullable(),
  updatedAt: z.string().nullable(),
  updatedBy: z.string().nullable(),
});

export const catalogSchema = z.object({
  maxRoomTypes: z.number().int(),
  maxPhotos: z.number().int(),
  roomTypes: z.array(z.object({ slot: z.string(), name: z.string() })),
  amenityGroups: z.array(
    z.object({ id: z.string(), label: z.string(), amenities: z.array(z.object({ key: z.string(), label: z.string() })) }),
  ),
});
