import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AdminBusinessCategoriesController } from "../controllers/admin-business-categories.controller.js";
import {
  adminCategoriesSchema,
  businessCategorySchema,
  CategoryParamsDto,
  ClientCategoryDto,
  clientCategoryResultSchema,
  CreateCategoryDto,
  UpdateCategoryDto,
} from "../dtos/admin-business-categories.dto.js";
import { ClientParamsDto } from "../dtos/admin-clients.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

/**
 * /api/v1/admin/business-categories and /api/v1/admin/clients/:ndid/business-category.
 * Reading needs `clients.view`, changing needs `clients.edit` (both base permissions).
 */
export class AdminBusinessCategoriesRoutes extends BaseRoutes {
  constructor(c: AdminBusinessCategoriesController, auth: AdminAuthenticateMiddleware) {
    super("/admin", { tag: "Admin clients" });
    const view = auth.require("clients.view");
    const edit = auth.require("clients.edit");
    const taken = { 409: "BUSINESS_CATEGORY_NAME_TAKEN" };

    this.get(
      "/business-categories",
      {
        summary: "Every business category, hidden ones too, with how many clients have each",
        response: { schema: adminCategoriesSchema },
      },
      view,
      c.page,
    );
    this.post(
      "/business-categories",
      {
        summary: "Add a business category",
        body: CreateCategoryDto,
        response: { status: 201, schema: businessCategorySchema },
        errors: taken,
      },
      edit,
      c.create,
    );
    this.patch(
      "/business-categories/:code",
      {
        summary: "Rename, reorder or hide a business category",
        description: "The code never changes, so clients keep it. A hidden category is not offered any more; clients that have it keep it.",
        params: CategoryParamsDto,
        body: UpdateCategoryDto,
        response: { schema: businessCategorySchema },
        errors: { ...taken, 404: "BUSINESS_CATEGORY_NOT_FOUND" },
      },
      edit,
      c.update,
    );
    this.put(
      "/clients/:ndid/business-category",
      {
        summary: "Set a client's business category",
        description: '{ category: { code } } from the list, { category: { name } } for "Other" (added if new), or null to clear. Logged.',
        params: ClientParamsDto,
        body: ClientCategoryDto,
        response: { schema: clientCategoryResultSchema },
        errors: { 404: "CLIENT_NOT_FOUND, BUSINESS_CATEGORY_NOT_FOUND" },
      },
      edit,
      c.setClient,
    );
  }
}
