import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { AdminClientsController } from "../controllers/admin-clients.controller.js";
import type { AdminDashboardSwitchController } from "../controllers/admin-dashboard-switch.controller.js";
import { switchPageSchema, ClientListQueryDto, ClientParamsDto, openedAccountSchema } from "../dtos/admin-clients.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

/**
 * /api/v1/admin/dashboard-switch/*: the hotel dashboard's account switcher, for staff signed in
 * to the dashboard with their own login (not the admin console's). Same rules as the console:
 * an active admin console user with `clients.open_account`, admins see only their assigned
 * properties, every opening is in the audit log. Replaces nexon /admin/get-all-clients and
 * /admin/switch-account (which checked nothing).
 */
export class AdminDashboardSwitchRoutes extends BaseRoutes {
  constructor(c: AdminClientsController, s: AdminDashboardSwitchController, hotelAuth: AuthenticateMiddleware, admin: AdminAuthenticateMiddleware) {
    super("/admin/dashboard-switch", { tag: "Admin clients" });
    const staff = [hotelAuth.require(), admin.requireStaffSignIn("clients.open_account")];

    this.get(
      "/clients",
      {
        summary: "Clients the signed-in staff member can switch into",
        description:
          "Hotel dashboard sign-in. Every word of `search` must match the hotel name, domain, hotel email or a login " +
          "email, in any order; an exact ndid also matches. Ordered by ndid; page with `after`=`nextCursor`.",
        query: ClientListQueryDto,
        response: { schema: switchPageSchema },
      },
      ...staff,
      s.list,
    );
    this.post(
      "/clients/:ndid/open",
      {
        summary: "Switch the hotel dashboard into a client's account",
        description:
          "Returns a 1-hour nexon-style token for the account holder (no refresh). Written to the audit log as " +
          "client.account_opened.",
        params: ClientParamsDto,
        response: { schema: openedAccountSchema },
        errors: {
          404: "CLIENT_NOT_FOUND, CLIENT_ACCOUNT_NOT_FOUND",
          409: "CLIENT_ACCOUNT_INACTIVE",
          503: "CLIENT_ACCOUNT_UNAVAILABLE",
        },
      },
      ...staff,
      c.openAccount,
    );
  }
}
