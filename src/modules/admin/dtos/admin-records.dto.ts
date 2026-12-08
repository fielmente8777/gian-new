import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { CLIENT_PRODUCT_KEYS } from "../constants/client-products.js";

export class ProductsListQueryDto extends BaseDto {
  static override readonly schema = z.object({
    kind: z.enum(["clients", "test"]).default("clients").meta({
      description: "clients = real hotels; test = Eazotel's own test dashboards",
    }),
  });
}
export type ProductsListQuery = z.infer<typeof ProductsListQueryDto.schema>;

export class ClientProductsBodyDto extends BaseDto {
  static override readonly schema = z.object({
    products: z
      .array(z.enum(CLIENT_PRODUCT_KEYS))
      .max(CLIENT_PRODUCT_KEYS.length)
      .meta({ description: "every product the client uses (the whole list: unticked = left out)" }),
    note: z.string().max(1000).default(""),
  });
}
export type ClientProductsBody = z.infer<typeof ClientProductsBodyDto.schema>;

export class ListingBodyDto extends BaseDto {
  static override readonly schema = z.object({
    mode: z.enum(["auto", "show", "hide"]).meta({
      description: "auto = default (test accounts hidden, others shown); show / hide = staff's choice",
    }),
  });
}
export type ListingBody = z.infer<typeof ListingBodyDto.schema>;
