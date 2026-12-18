import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AdminCampaignSenderController } from "../controllers/admin-campaign-sender.controller.js";
import { campaignSendersSchema, ChangeCampaignSenderDto } from "../dtos/admin-campaign-sender.dto.js";
import { ClientParamsDto, ClientPropertyParamsDto } from "../dtos/admin-clients.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

/** /api/v1/admin/clients/:ndid/campaign-senders: who the client's email campaigns come from. */
export class AdminCampaignSenderRoutes extends BaseRoutes {
  constructor(c: AdminCampaignSenderController, auth: AdminAuthenticateMiddleware) {
    super("/admin/clients", { tag: "Admin clients" });

    this.get(
      "/:ndid/campaign-senders",
      {
        summary: "Each property's email campaign sender (From)",
        description:
          "The order gian uses: a verified Amazon sender (ses_senders), else the hotel's own mailbox, else " +
          "support@eazotel.com via Eazotel. `changeableDomain`: any address on it can be set here.",
        params: ClientParamsDto,
        response: { schema: campaignSendersSchema },
        errors: { 404: "CLIENT_NOT_FOUND" },
      },
      auth.require("clients.view"),
      c.list,
    );
    this.put(
      "/:ndid/campaign-senders/:hid",
      {
        summary: "Change the From address of a property's Amazon sender",
        description:
          "Only an address on the domain Amazon has verified (no new verification). gian uses it from the next " +
          "email (it re-reads within a minute). Logged.",
        params: ClientPropertyParamsDto,
        body: ChangeCampaignSenderDto,
        response: { schema: campaignSendersSchema },
        errors: { 404: "CLIENT_NOT_FOUND, PROPERTY_NOT_FOUND", 422: "NO_AMAZON_SENDER, INVALID_EMAIL, FROM_NOT_VERIFIED" },
      },
      auth.require("clients.edit"),
      c.change,
    );
  }
}
