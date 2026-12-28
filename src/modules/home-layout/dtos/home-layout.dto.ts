import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { HOME_HEADLINES, HOME_SECTIONS } from "../types/home-layout.types.js";

const hid = z.string().trim().min(1).max(32).meta({ description: "the property" });

export class HomeLayoutQueryDto extends BaseDto {
  static override readonly schema = z.object({ hid });
}
export type HomeLayoutQuery = z.infer<typeof HomeLayoutQueryDto.schema>;

const section = z.object({ key: z.enum(HOME_SECTIONS), visible: z.boolean() });

export class HomeLayoutBodyDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    headline: z.enum(HOME_HEADLINES).nullable().meta({ description: "whose numbers sit at the top; null = automatic" }),
    sections: z
      .array(section)
      .min(1)
      .max(HOME_SECTIONS.length)
      .meta({ description: "blocks in the order shown; ones left out are added at the end, hidden" }),
  });
}
export type HomeLayoutBody = z.infer<typeof HomeLayoutBodyDto.schema>;

export const homeLayoutSchema = z.object({
  hid: z.string(),
  saved: z.boolean().meta({ description: "false: nothing chosen yet, the dashboard orders by what is connected" }),
  canChange: z.boolean(),
  headline: z.enum(HOME_HEADLINES).nullable(),
  sections: z.array(section),
  updatedAt: z.date().nullable(),
  updatedBy: z.object({ email: z.string(), staffEmail: z.string().nullable() }).nullable(),
});
