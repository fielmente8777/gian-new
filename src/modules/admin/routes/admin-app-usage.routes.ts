import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AdminAppUsageController } from "../controllers/admin-app-usage.controller.js";
import { AppUsageQueryDto, appUsageSchema, liveUsageSchema } from "../dtos/admin-app-usage.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

/**
 * /api/v1/admin/app-usage: how Eazotel's mobile app is used (Google Analytics). Counts only, no
 * person or hotel, so every admin may see it (`app_usage.view`, a base permission).
 */
export class AdminAppUsageRoutes extends BaseRoutes {
  constructor(c: AdminAppUsageController, auth: AdminAuthenticateMiddleware) {
    super("/admin/app-usage", { tag: "Admin app usage" });
    const view = auth.require("app_usage.view");
    const errors = {
      409: "GOOGLE_NO_ACCESS | GOOGLE_SIGN_IN_EXPIRED",
      429: "GOOGLE_RATE_LIMITED",
      503: "GOOGLE_API_DISABLED | GOOGLE_UNAVAILABLE",
    };

    this.get(
      "/",
      {
        summary: "Users, pages, features and versions of the mobile app",
        description: "Kept for 10 minutes. `configured: false` when the APP_USAGE_* settings are empty.",
        query: AppUsageQueryDto,
        response: { schema: appUsageSchema },
        errors,
      },
      view,
      c.view,
    );
    this.get(
      "/live",
      {
        summary: "People in the app in the last 30 minutes, and on which pages",
        description: "Kept for 1 minute.",
        response: { schema: liveUsageSchema },
        errors,
      },
      view,
      c.live,
    );
  }
}
