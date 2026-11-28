import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AdminEmailChecksController } from "../controllers/admin-email-checks.controller.js";
import { emailChecksSchema, SaveEmailChecksDto } from "../dtos/admin-email-checks.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

/**
 * /api/v1/admin/email-checks: gian's paid "Check mailboxes" (Amazon asks whether each address on
 * a hotel's list still has a mailbox, without sending anything; US$0.01 an address).
 *   email_checks.manage (advanced; super admins have it): see it and change it.
 */
export class AdminEmailChecksRoutes extends BaseRoutes {
  constructor(c: AdminEmailChecksController, auth: AdminAuthenticateMiddleware) {
    super("/admin/email-checks", { tag: "Admin email checks" });
    const manage = auth.require("email_checks.manage");

    this.get(
      "/",
      {
        summary: "Check mailboxes: on / off, daily limits, and what it has cost",
        description:
          "Usage comes from gian's runs (email_mailbox_jobs): the last 24 hours and this month, with the 10 latest runs.",
        response: { schema: emailChecksSchema },
      },
      manage,
      c.view,
    );
    this.put(
      "/",
      {
        summary: "Switch Check mailboxes on or off, or change its daily limits",
        description:
          "gian reads it within 30 seconds. Once saved here, gian's MAILBOX_CHECK server setting no longer decides. Logged.",
        body: SaveEmailChecksDto,
        response: { schema: emailChecksSchema },
      },
      manage,
      c.save,
    );
  }
}
