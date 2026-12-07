import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { AnalyticsController } from "../controllers/analytics.controller.js";
import { AnalyticsQueryDto, callAnalyticsSchema, leadStatsSchema } from "../dtos/analytics.dto.js";

const ERRORS = { 403: "PROPERTY_ACCESS_DENIED" };

/** /api/v1/analytics/* */
export class AnalyticsRoutes extends BaseRoutes {
  constructor(c: AnalyticsController, auth: AuthenticateMiddleware) {
    super("/analytics", { tag: "Analytics" });
    const signedIn = auth.require();

    this.get(
      "/leads",
      {
        summary: "Lead numbers of one property (home page)",
        description:
          "Total, converted, per source and per stage in the window (all time without one), plus today's leads " +
          "and the WhatsApp conversations. Held leads (services stopped) are not counted. Replaces gian " +
          "GET /api/v1/analytics.",
        query: AnalyticsQueryDto,
        response: { schema: leadStatsSchema },
        errors: ERRORS,
      },
      signedIn,
      c.leads,
    );
    this.get(
      "/calls",
      {
        summary: "Call analytics of one property (Exotel)",
        description:
          "Totals against the same-length window before, a daily chart (India days), status / direction / stage " +
          "counts and the top 10 callers. Default window: the last 30 days. Replaces gian GET /api/v1/call/analytics.",
        query: AnalyticsQueryDto,
        response: { schema: callAnalyticsSchema },
        errors: ERRORS,
      },
      signedIn,
      c.calls,
    );
  }
}
