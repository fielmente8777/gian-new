import type { RequestHandler } from "express";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { BusinessCategoriesController } from "../controllers/business-categories.controller.js";
import { CategoryChoiceDto, clientCategorySchema, publicCategoriesSchema } from "../dtos/business-categories.dto.js";

/** /api/v1/business-categories/mine: the signed-in client's own category. */
export class BusinessCategoriesRoutes extends BaseRoutes {
  constructor(c: BusinessCategoriesController, auth: AuthenticateMiddleware, limit: RequestHandler) {
    super("/business-categories", { tag: "Business categories" });
    const signedIn = auth.require();
    this.get(
      "/mine",
      {
        summary: "The client's business category and the list to pick from",
        response: { schema: clientCategorySchema },
      },
      signedIn,
      c.mine,
    );
    this.put(
      "/mine",
      {
        summary: "Change the client's business category",
        description:
          'Send { code } for one from the list, or { name } for "Other": a category of that name is reused, else a new ' +
          "one is added for everyone to pick. Owner or admin of the account only (403 BUSINESS_CATEGORY_OWNER_ONLY).",
        body: CategoryChoiceDto,
        response: { schema: clientCategorySchema },
        errors: { 404: "BUSINESS_CATEGORY_NOT_FOUND" },
      },
      signedIn,
      limit,
      c.setMine,
    );
  }
}

/** /api/v1/public/business-categories: no sign-in (onboarding). */
export class PublicBusinessCategoriesRoutes extends BaseRoutes {
  constructor(c: BusinessCategoriesController) {
    super("/public", { tag: "Business categories" });
    this.get(
      "/business-categories",
      {
        summary: "Business categories a new client can pick (onboarding)",
        description: 'Active ones, in display order. Show "Other" after them; send its typed name where a category is saved.',
        response: { schema: publicCategoriesSchema },
      },
      c.publicList,
    );
  }
}
