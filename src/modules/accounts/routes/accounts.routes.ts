import type { RequestHandler } from "express";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { AccountsController } from "../controllers/accounts.controller.js";
import { accountSchema, CreateAccountDto, CreatePropertyDto, propertySchema } from "../dtos/accounts.dto.js";

/** /api/v1/accounts and /api/v1/properties: setting up an account and adding locations. */
export class AccountsRoutes extends BaseRoutes {
  constructor(c: AccountsController, auth: AuthenticateMiddleware, limit: RequestHandler) {
    super("/", { tag: "Accounts" });
    const signedIn = auth.require();

    this.post(
      "/accounts",
      {
        summary: "Set up the signed-in account: first property, website, booking engine and free trial",
        description:
          "One call for the onboarding form. Replaces nexon /eazotel/createwebsite and gian /api/v1/onboarding, and " +
          "writes their records in their shapes (Zucks_profile, WebsiteData, BookingEngineData, OTADetails, " +
          "Zucks_hotellinks, Zucks_otp_storage, subscriptions). Safe to call again: parts already made are " +
          "skipped, so a retry finishes the set-up and never makes a second property or trial. 201 when " +
          "something was set up, 200 with created: false when it was all there. Account admins only.",
        body: CreateAccountDto,
        response: { status: 201, schema: accountSchema },
        errors: { 403: "ACCOUNT_ADMIN_ONLY" },
      },
      limit,
      signedIn,
      c.create,
    );
    this.post(
      "/properties",
      {
        summary: "Add another location to the account",
        description:
          "Replaces nexon /multilocation/addlocations/dashboard. The new location starts with a copy of the first " +
          "location's website content and booking engine look (no gateway keys), showing its own phone, email, " +
          "address and map when they are sent. Account admins only.",
        body: CreatePropertyDto,
        response: { status: 201, schema: propertySchema },
        errors: { 403: "ACCOUNT_ADMIN_ONLY", 404: "ACCOUNT_NOT_SET_UP" },
      },
      limit,
      signedIn,
      c.addProperty,
    );
  }
}
