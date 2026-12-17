import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AdminRecordsController } from "../controllers/admin-records.controller.js";
import { ClientParamsDto, ClientPropertyParamsDto } from "../dtos/admin-clients.dto.js";
import { ClientProductsBodyDto, ListingBodyDto, ProductsListQueryDto } from "../dtos/admin-records.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

/**
 * /api/v1/admin/client-products: which products each client really uses. A record for Eazotel
 * only: saving it switches nothing for the hotel.
 */
export class AdminClientProductsRoutes extends BaseRoutes {
  constructor(c: AdminRecordsController, auth: AdminAuthenticateMiddleware) {
    super("/admin/client-products", { tag: "Admin clients" });
    this.get(
      "/",
      {
        summary: "Every client with the products staff ticked, its plan and paid add-ons",
        description: "Within the person's properties, trash left out. `products` is the list of products to tick.",
        query: ProductsListQueryDto,
      },
      auth.require("clients.view"),
      c.listProducts,
    );
    this.put(
      "/:ndid",
      {
        summary: "Save which products a client uses, and a note (record only)",
        description: "Logged as client.products_changed with what was added and removed.",
        params: ClientParamsDto,
        body: ClientProductsBodyDto,
        errors: { 404: "CLIENT_NOT_FOUND" },
      },
      auth.require("clients.edit"),
      c.saveProducts,
    );
  }
}

/**
 * /api/v1/admin/booking-engine/listing: which properties guests can find in the booking engine's
 * hotel search. Test accounts are hidden by default. A property's own link always works.
 */
export class AdminEngineListingRoutes extends BaseRoutes {
  constructor(c: AdminRecordsController, auth: AdminAuthenticateMiddleware) {
    super("/admin/booking-engine", { tag: "Admin clients" });
    this.get(
      "/listing",
      {
        summary: "Every property with a booking engine: in the hotel search or not, and why",
        description: "mode auto = default rule (test accounts hidden); show / hide = staff's choice. bookable = has rooms.",
      },
      auth.require("clients.view"),
      c.listing,
    );
    this.put(
      "/listing/:ndid/:hid",
      {
        summary: "Show or hide a property in the hotel search, or back to the default",
        description: "Guests see the change within about 3 minutes (search caches). Logged as booking_engine.listing_changed.",
        params: ClientPropertyParamsDto,
        body: ListingBodyDto,
        errors: { 404: "PROPERTY_NOT_FOUND" },
      },
      auth.require("clients.edit"),
      c.setListing,
    );
  }
}
