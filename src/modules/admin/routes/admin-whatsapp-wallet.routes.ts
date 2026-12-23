import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { AdminWhatsappWalletController } from "../controllers/admin-whatsapp-wallet.controller.js";
import {
  AdjustWalletDto,
  adjustWalletSchema,
  clientWalletSchema,
  WalletClientParamsDto,
  walletListSchema,
} from "../dtos/admin-whatsapp-wallet.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

const ERRORS = {
  404: "CLIENT_NOT_FOUND (also for a client outside your properties), WHATSAPP_ACCOUNT_NOT_FOUND",
  409: "DUPLICATE_REQUEST",
  422: "WHATSAPP_BALANCE_TOO_LOW",
};
const ADJUST_TEXT =
  "Adds to or takes from one WhatsApp number's wallet (gian's hotelwhatsappaccounts.wallet, rupees). A removal " +
  "can't take the balance below zero. The same idempotencyKey applies once. Written to the activity log as " +
  "whatsapp.wallet_added / whatsapp.wallet_removed with the balance before and after.";

/**
 * /api/v1/admin/whatsapp-wallet/*: the admin console's WhatsApp balances.
 *   clients.view (base):        every number's balance, a client's numbers and history
 *   whatsapp.wallet (advanced): add or take balance
 * Admins who see only their assigned properties see and change only those clients.
 */
export class AdminWhatsappWalletRoutes extends BaseRoutes {
  constructor(c: AdminWhatsappWalletController, auth: AdminAuthenticateMiddleware) {
    super("/admin/whatsapp-wallet", { tag: "Admin WhatsApp balance" });

    this.get(
      "/accounts",
      { summary: "Every WhatsApp number's balance, lowest first", response: { schema: walletListSchema } },
      auth.require("clients.view"),
      c.list,
    );
    this.get(
      "/clients/:ndid",
      {
        summary: "A client's WhatsApp numbers, balances and recent changes",
        description: "History: staff changes and recharges the hotel paid online, newest first (30 lines).",
        params: WalletClientParamsDto,
        response: { schema: clientWalletSchema },
        errors: { 404: ERRORS[404] },
      },
      auth.require("clients.view"),
      c.client,
    );
    this.post(
      "/clients/:ndid/adjust",
      {
        summary: "Add or take WhatsApp balance",
        description: ADJUST_TEXT,
        params: WalletClientParamsDto,
        body: AdjustWalletDto,
        response: { schema: adjustWalletSchema },
        errors: ERRORS,
      },
      auth.require("whatsapp.wallet"),
      c.adjust,
    );
  }
}

/**
 * /api/v1/admin/dashboard-switch/clients/:ndid/whatsapp-wallet: the same, from the hotel dashboard
 * while staff are switched into the client. Called with the staff member's own dashboard sign-in
 * (the dashboard keeps it beside the client's token), like the account switcher: an active admin
 * console user with `whatsapp.wallet`.
 */
export class AdminDashboardWalletRoutes extends BaseRoutes {
  constructor(c: AdminWhatsappWalletController, hotelAuth: AuthenticateMiddleware, admin: AdminAuthenticateMiddleware) {
    super("/admin/dashboard-switch", { tag: "Admin WhatsApp balance" });
    const staff = [hotelAuth.require(), admin.requireStaffSignIn("whatsapp.wallet")];

    this.get(
      "/clients/:ndid/whatsapp-wallet",
      {
        summary: "A client's WhatsApp balances (staff in the hotel dashboard)",
        params: WalletClientParamsDto,
        response: { schema: clientWalletSchema },
        errors: { 404: ERRORS[404] },
      },
      ...staff,
      c.client,
    );
    this.post(
      "/clients/:ndid/whatsapp-wallet/adjust",
      {
        summary: "Add or take WhatsApp balance (staff in the hotel dashboard)",
        description: ADJUST_TEXT,
        params: WalletClientParamsDto,
        body: AdjustWalletDto,
        response: { schema: adjustWalletSchema },
        errors: ERRORS,
      },
      ...staff,
      c.adjust,
    );
  }
}
