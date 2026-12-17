import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AdminClientIntegrationsController } from "../controllers/admin-client-integrations.controller.js";
import {
  ClientIntegrationAppParamsDto,
  clientIntegrationsSchema,
  ClientPropertyBodyDto,
  disconnectResultSchema,
  ExotelKeysDto,
  metaSignInLinkSchema,
} from "../dtos/admin-client-integrations.dto.js";
import { ClientParamsDto } from "../dtos/admin-clients.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

/**
 * /api/v1/admin/clients/:ndid/integrations. Reading needs `clients.view`; every change needs
 * `clients.integrations` (advanced). The same records the hotel dashboard reads, so both agree.
 */
export class AdminClientIntegrationsRoutes extends BaseRoutes {
  constructor(c: AdminClientIntegrationsController, auth: AdminAuthenticateMiddleware) {
    super("/admin/clients", { tag: "Admin clients" });
    const manage = auth.require("clients.integrations");
    const notFound = { 404: "CLIENT_NOT_FOUND, PROPERTY_NOT_FOUND" };

    this.get(
      "/:ndid/integrations",
      {
        summary: "A client's apps, per property",
        description:
          "Read from each app's own records, exactly what the hotel's Integrations page shows. `capabilities` says " +
          "which actions this server can do (its env).",
        params: ClientParamsDto,
        response: { schema: clientIntegrationsSchema },
        errors: { 404: "CLIENT_NOT_FOUND" },
      },
      auth.require("clients.view"),
      c.page,
    );
    this.post(
      "/:ndid/integrations/:app/disconnect",
      {
        summary: "Disconnect an app from a property",
        description:
          "app: meta_leads, whatsapp, exotel, gmail, google_analytics. Meta: the property's pages are unlinked (pages " +
          "Eazotel linked for other clients keep their links). WhatsApp: the same steps as the hotel's own disconnect " +
          "(needs META_SYSTEM_USER_TOKEN). Exotel: the keys are deleted once no property uses them. Logged.",
        params: ClientIntegrationAppParamsDto,
        body: ClientPropertyBodyDto,
        response: { schema: disconnectResultSchema },
        errors: { ...notFound, 422: "WHATSAPP_DISCONNECT_FAILED", 503: "INTEGRATION_NOT_CONFIGURED" },
      },
      manage,
      c.disconnect,
    );
    this.put(
      "/:ndid/integrations/exotel",
      {
        summary: "Save the client's Exotel keys and turn Exotel on for a property",
        description:
          "Encrypted the way gian reads them (needs EXOTEL_ENCRYPTION_SECRET = gian's ENCRYPTION_SECRET). One set of " +
          "keys per client. The keys are never sent back. Logged (without the keys).",
        params: ClientParamsDto,
        body: ExotelKeysDto,
        errors: { ...notFound, 503: "INTEGRATION_NOT_CONFIGURED" },
      },
      manage,
      c.exotelKeys,
    );
    this.post(
      "/:ndid/integrations/meta/sign-in-link",
      {
        summary: "A Sign in with Meta link for the hotel (valid 3 days)",
        description:
          "Send it to the hotel: whoever opens it signs in with Meta and the pages they choose send their leads to this " +
          "property. 503 META_NOT_CONFIGURED while sign-in still runs through gian. Logged.",
        params: ClientParamsDto,
        body: ClientPropertyBodyDto,
        response: { schema: metaSignInLinkSchema },
        errors: { ...notFound, 503: "META_NOT_CONFIGURED" },
      },
      manage,
      c.metaLink,
    );
  }
}
