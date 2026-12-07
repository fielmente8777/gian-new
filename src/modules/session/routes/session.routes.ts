import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { SessionController } from "../controllers/session.controller.js";
import { sessionViewSchema } from "../dtos/session.dto.js";

/** GET /api/v1/session */
export class SessionRoutes extends BaseRoutes {
  constructor(c: SessionController, auth: AuthenticateMiddleware) {
    super("/session", { tag: "Session" });
    this.get(
      "/",
      {
        summary: "Everything the dashboard needs at start-up, in one call",
        description:
          "The signed-in person, their own access, the account, the properties they may open, the subscription and " +
          "the website/booking-engine links. Replaces nexon's /eazotel/getuser, /user/user-details and " +
          "/cms/get/navbar and gian's /subscription/my. Access is the signed-in person's, read fresh from the " +
          "database. `needsOnboarding` true = send the user to onboarding. Website content (pages, menus) is not " +
          "here; it stays its own call.",
        response: { schema: sessionViewSchema },
        errors: { 401: "UNAUTHORIZED" },
      },
      auth.require(),
      c.get,
    );
  }
}
