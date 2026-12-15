import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { businessCategorySchema, categoryChoice, categoryCode, categoryName } from "../../business-categories/index.js";

const sortOrder = z.number().int().min(0).max(100_000);

export class CategoryParamsDto extends BaseDto {
  static override readonly schema = z.object({ code: categoryCode });
}
export type CategoryParams = z.infer<typeof CategoryParamsDto.schema>;

export class CreateCategoryDto extends BaseDto {
  static override readonly schema = z.object({ name: categoryName, sortOrder: sortOrder.optional() });
}
export type CreateCategoryBody = z.infer<typeof CreateCategoryDto.schema>;

export class UpdateCategoryDto extends BaseDto {
  static override readonly schema = z
    .object({ name: categoryName.optional(), isActive: z.boolean().optional(), sortOrder: sortOrder.optional() })
    .refine((b) => Object.keys(b).length > 0, { error: "Send at least one field to change" });
}
export type UpdateCategoryBody = z.infer<typeof UpdateCategoryDto.schema>;

export class ClientCategoryDto extends BaseDto {
  static override readonly schema = z.object({
    category: categoryChoice.nullable().meta({ description: '{ code } from the list, { name } for "Other", null to clear' }),
  });
}
export type ClientCategoryBody = z.infer<typeof ClientCategoryDto.schema>;

const adminCategorySchema = businessCategorySchema.extend({ clients: z.number() });
export const adminCategoriesSchema = z.object({ categories: z.array(adminCategorySchema), withoutCategory: z.number() });
export { businessCategorySchema };
export const clientCategoryResultSchema = z.object({ ndid: z.string(), businessCategory: businessCategorySchema.nullable() });
