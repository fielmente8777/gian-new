import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { LeadsController } from "../controllers/leads.controller.js";
import { leadPageSchema, LeadListQueryDto } from "../dtos/leads.dto.js";

/** /api/v1/leads/* */
export class LeadsRoutes extends BaseRoutes {
  constructor(c: LeadsController, auth: AuthenticateMiddleware) {
    super("/leads", { tag: "Leads" });
    this.get(
      "/",
      {
        summary: "The leads of one property, newest first",
        description:
          "Paged (`page`, `limit` ≤ 100) with the dashboard's filters. Same rules as gian's GET /api/v1/leads/get: " +
          "held leads are never shown, the every-lead page shows leads with a phone or email (and Instagram DMs), " +
          "a lead's time is Meta's form time when it has one.",
        query: LeadListQueryDto,
        response: { schema: leadPageSchema },
        errors: { 403: "PROPERTY_ACCESS_DENIED" },
      },
      auth.require(),
      c.list,
    );
  }
}
