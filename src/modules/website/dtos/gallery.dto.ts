import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

const hid = z.string().trim().min(1).max(32);
const category = z.string().trim().min(1, "Name the category").max(40);
const link = z.url({ protocol: /^https$/, error: "Photos must be https links" }).max(2000);

export class HidQueryDto extends BaseDto {
  static override readonly schema = z.object({ hid });
}

export class AddImagesDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    category: category.meta({ description: "an existing category, or a new one (it is made)" }),
    images: z.array(link).min(1).max(20),
  });
}
export type AddImagesBody = z.infer<typeof AddImagesDto.schema>;

export class RemoveImageDto extends BaseDto {
  static override readonly schema = z.object({ hid, category, image: link });
}
export type RemoveImageBody = z.infer<typeof RemoveImageDto.schema>;

export class ReorderDto extends BaseDto {
  static override readonly schema = z.object({ hid, category, images: z.array(link).max(60) });
}
export type ReorderBody = z.infer<typeof ReorderDto.schema>;

export class EngineBannerDto extends BaseDto {
  static override readonly schema = z.object({ hid, image: link });
}
export type EngineBannerBody = z.infer<typeof EngineBannerDto.schema>;

export const galleryViewSchema = z.object({
  categories: z.array(z.object({ name: z.string(), images: z.array(z.string()), required: z.boolean() })),
  engineBanner: z.string().nullable(),
});

export class PublicPhotosQueryDto extends BaseDto {
  static override readonly schema = z.object({
    id: z.string().trim().min(1).max(64).meta({ description: "the account (ndid), as in the booking link ?id=" }),
    hid,
  });
}
export type PublicPhotosQuery = z.infer<typeof PublicPhotosQueryDto.schema>;

export const photoLibrarySchema = galleryViewSchema.extend({
  rooms: z.array(z.object({ id: z.string(), name: z.string(), type: z.string(), photos: z.array(z.string()) })),
});
