import { z } from "zod";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AdminClientViewersController } from "../controllers/admin-client-viewers.controller.js";
import {
  addClientViewersResultSchema,
  AddClientViewersDto,
  clientViewerSchema,
  clientViewersPageSchema,
  clientViewerWithPasswordSchema,
  ClientViewerParamsDto,
  CreateClientViewerDto,
  ResetClientViewerPasswordDto,
  SetClientViewerEnabledDto,
  SuggestClientViewerQueryDto,
} from "../dtos/admin-client-viewers.dto.js";
import { ClientParamsDto } from "../dtos/admin-clients.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

/**
 * /api/v1/admin/clients/:ndid/viewers: a client's view-only logins (viewers module). Seeing
 * them needs clients.view; making or changing them needs clients.team, like the hotel team.
 */
export class AdminClientViewersRoutes extends BaseRoutes {
  constructor(c: AdminClientViewersController, auth: AdminAuthenticateMiddleware) {
    super("/admin/clients", { tag: "Admin clients" });
    const notFound = { 404: "CLIENT_NOT_FOUND, VIEWER_NOT_FOUND" };

    this.get(
      "/:ndid/viewers",
      {
        summary: "A client's view-only logins",
        description: "With the client's properties and the areas a login can be given.",
        params: ClientParamsDto,
        response: { schema: clientViewersPageSchema },
        errors: { 404: "CLIENT_NOT_FOUND" },
      },
      auth.require("clients.view"),
      c.list,
    );
    this.get(
      "/:ndid/viewers/suggest",
      {
        summary: "Suggest a free Login ID",
        params: ClientParamsDto,
        query: SuggestClientViewerQueryDto,
        response: { schema: z.object({ loginId: z.string() }) },
        errors: { 404: "CLIENT_NOT_FOUND" },
      },
      auth.require("clients.team"),
      c.suggest,
    );
    this.post(
      "/:ndid/viewers",
      {
        summary: "Make a view-only login",
        description:
          "Sees every property and page of the client (not Team management), changes nothing, gets no notifications. " +
          "The password is made here and is in this answer only. Logged.",
        params: ClientParamsDto,
        body: CreateClientViewerDto,
        response: { status: 201, schema: clientViewerWithPasswordSchema },
        errors: {
          400: "VIEWER_INVALID",
          403: "VIEWER_OUT_OF_SCOPE",
          404: "CLIENT_NOT_FOUND",
          409: "VIEWER_LOGIN_ID_TAKEN, VIEWER_EMAIL_HAS_ACCOUNT, VIEWER_LIMIT",
        },
      },
      auth.require("clients.team"),
      c.create,
    );
    this.post(
      "/:ndid/viewers/bulk",
      {
        summary: "Make several view-only logins at once",
        description:
          "Login IDs: emails (name@company.com) or <who>.<hotel>. Every row is checked first: when any has a problem " +
          "nothing is made (`rejected`, `problems` by row); `checkOnly` stops after the check. Then they are made one " +
          "by one; passwords made here are in this answer only. Each login made is logged.",
        params: ClientParamsDto,
        body: AddClientViewersDto,
        response: { schema: addClientViewersResultSchema },
        errors: { 400: "VIEWER_INVALID", 403: "VIEWER_OUT_OF_SCOPE", 404: "CLIENT_NOT_FOUND" },
      },
      auth.require("clients.team"),
      c.createMany,
    );
    this.post(
      "/:ndid/viewers/:viewerId/reset-password",
      {
        summary: "Change a view-only login's password",
        description:
          "`password` typed (8+ characters), or left out for one made here (in this answer only). Open sessions end. Logged.",
        params: ClientViewerParamsDto,
        body: ResetClientViewerPasswordDto,
        response: { schema: clientViewerWithPasswordSchema },
        errors: notFound,
      },
      auth.require("clients.team"),
      c.resetPassword,
    );
    this.patch(
      "/:ndid/viewers/:viewerId",
      {
        summary: "Switch a view-only login on or off, or change what it can see",
        description: "`access`: { hids, areas } (null = all); open sessions end so the menu matches. Logged.",
        params: ClientViewerParamsDto,
        body: SetClientViewerEnabledDto,
        response: { schema: clientViewerSchema },
        errors: notFound,
      },
      auth.require("clients.team"),
      c.setEnabled,
    );
    this.delete(
      "/:ndid/viewers/:viewerId",
      {
        summary: "Remove a view-only login",
        params: ClientViewerParamsDto,
        response: { schema: clientViewerSchema },
        errors: notFound,
      },
      auth.require("clients.team"),
      c.remove,
    );
  }
}
