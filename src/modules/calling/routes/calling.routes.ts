import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { CallingController } from "../controllers/calling.controller.js";
import { balanceAlertSchema } from "../dtos/calling.dto.js";

/** /api/v1/calling/* */
export class CallingRoutes extends BaseRoutes {
  constructor(c: CallingController, auth: AuthenticateMiddleware) {
    super("/calling", { tag: "Calling" });
    this.get(
      "/balance-alert",
      {
        summary: "What this user should be told about the Exotel balance",
        description:
          "From the balance readings gian saves every hour. Admins: amount, days left, recharge link. Team members " +
          "who can call: only that calls will stop. Everyone else, or no Exotel: level none. Never fails. " +
          "Replaces gian GET /api/v1/call/balance-alert.",
        response: { schema: balanceAlertSchema },
      },
      auth.require(),
      c.balanceAlert,
    );
  }
}
