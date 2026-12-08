import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { ClientParams, ClientPropertyParams } from "../dtos/admin-clients.dto.js";
import type { ClientProductsBody, ListingBody, ProductsListQuery } from "../dtos/admin-records.dto.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type { AdminClientProductsService } from "../services/admin-client-products.service.js";
import type { AdminEngineListingService } from "../services/admin-engine-listing.service.js";

/** The Products record and the booking engine's hotel search list. HTTP only. */
export class AdminRecordsController extends BaseController {
  constructor(
    private readonly products: AdminClientProductsService,
    private readonly engineListing: AdminEngineListingService | null,
  ) {
    super();
  }

  async listProducts(req: Request, res: Response): Promise<void> {
    const { kind } = req.validated?.query as ProductsListQuery;
    this.ok(res, await this.products.list(AdminAuthenticateMiddleware.of(req), kind));
  }

  async saveProducts(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as ClientParams;
    this.ok(res, await this.products.save(AdminAuthenticateMiddleware.of(req), ndid, req.body as ClientProductsBody, req.ip));
  }

  async listing(req: Request, res: Response): Promise<void> {
    this.ok(res, { properties: await this.engineListing!.overview(AdminAuthenticateMiddleware.of(req)) });
  }

  async setListing(req: Request, res: Response): Promise<void> {
    const { ndid, hid } = req.validated?.params as ClientPropertyParams;
    const { mode } = req.body as ListingBody;
    this.ok(res, await this.engineListing!.setMode(AdminAuthenticateMiddleware.of(req), ndid, hid, mode, req.ip));
  }
}
