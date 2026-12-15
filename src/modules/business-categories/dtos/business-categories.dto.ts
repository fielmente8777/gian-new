import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

export const categoryCode = z.string().trim().regex(/^[a-z0-9_]{1,40}$/, "Invalid category");
export const categoryName = z
  .string()
  .trim()
  .min(2, "Type at least 2 characters")
  .max(60, "Keep it under 60 characters")
  .regex(/[\p{L}\p{N}]/u, "Type a name");

/** a category from the list (`code`), or a new one typed under "Other" (`name`) */
export const categoryChoice = z.union([
  z.object({ code: categoryCode }).strict(),
  z.object({ name: categoryName }).strict(),
]);

export class CategoryChoiceDto extends BaseDto {
  static override readonly schema = categoryChoice;
}

export const businessCategorySchema = z.object({
  code: z.string(),
  name: z.string(),
  isActive: z.boolean(),
  sortOrder: z.number(),
  addedBy: z.object({ kind: z.enum(["seed", "staff", "client"]), email: z.string().nullable(), ndid: z.string().nullable() }),
  createdAt: z.date().nullable(),
});
export const publicCategoriesSchema = z.array(z.object({ code: z.string(), name: z.string() }));
export const clientCategorySchema = z.object({
  current: businessCategorySchema.nullable(),
  categories: z.array(businessCategorySchema),
  canChange: z.boolean(),
});
