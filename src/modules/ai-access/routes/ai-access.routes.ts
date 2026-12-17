import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { AiAccessController } from "../controllers/ai-access.controller.js";
import { aiAccessSchema } from "../dtos/ai-access.dto.js";

/** /api/v1/ai-credits/status */
export class AiAccessRoutes extends BaseRoutes {
  constructor(c: AiAccessController, auth: AuthenticateMiddleware) {
    super("/ai-credits", { tag: "AI credits" });
    this.get(
      "/status",
      {
        summary: "Can this account use AI right now",
        description:
          "Paused when charging is on and the wallet is suspended or empty. The dashboard turns AI buttons off " +
          "while paused. Replaces gian GET /api/v1/ai-credits/status.",
        response: { schema: aiAccessSchema },
      },
      auth.require(),
      c.status,
    );
  }
}
