import type { RequestHandler } from "express";
import { z } from "zod";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { ViewersController } from "../controllers/viewers.controller.js";
import {
  addViewersResultSchema,
  AddViewersDto,
  CreateViewerDto,
  ResetViewerPasswordDto,
  SetViewerEnabledDto,
  ViewerActivityDto,
  SuggestLoginIdQueryDto,
  ViewerLoginDto,
  ViewerParamsDto,
  viewerSchema,
  viewersPageSchema,
  viewerSignInSchema,
  viewerWithPasswordSchema,
} from "../dtos/viewers.dto.js";

/** /api/v1/viewer/*: signing in with a Login ID. */
class ViewerSignInRoutes extends BaseRoutes {
  constructor(c: ViewersController, loginLimit: RequestHandler, reportLimit: RequestHandler) {
    super("/viewer", { tag: "View-only logins" });
    this.post(
      "/login",
      {
        summary: "Sign in with a view-only Login ID",
        description:
          "Returns a token for the read-only gateway (/api/v1/viewer/proxy/*) only. nexon, gian and every other " +
          "gian-new route refuse it. No refresh: sign in again after VIEWER_SESSION_TTL.",
        body: ViewerLoginDto,
        response: { schema: viewerSignInSchema },
        errors: { 401: "VIEWER_LOGIN_FAILED, VIEWER_SESSION_ENDED" },
      },
      loginLimit,
      c.login,
    );
    this.get(
      "/me",
      {
        summary: "Who this view-only token belongs to",
        description: "401 VIEWER_SESSION_ENDED once it was switched off, removed or its password reset.",
        response: { schema: z.object({ loginId: z.string(), name: z.string(), ndid: z.string() }) },
        errors: { 401: "VIEWER_SESSION_ENDED" },
      },
      c.me,
    );
    this.post(
      "/activity",
      {
        summary: "Pages a view-only login opened",
        description:
          "Sent by the dashboard with the view-only token. Up to 20 per call; the same page within 5 minutes is " +
          "one line. Shown in the hotel activity log.",
        body: ViewerActivityDto,
        response: { schema: z.object({ recorded: z.number().int() }) },
        errors: { 401: "VIEWER_SESSION_ENDED" },
      },
      reportLimit,
      c.report,
    );
  }
}

/** /api/v1/viewers/*: the hotel's owner and admins manage the client's view-only logins. */
class ViewerAccountsRoutes extends BaseRoutes {
  constructor(c: ViewersController, auth: AuthenticateMiddleware, manageLimit: RequestHandler) {
    super("/viewers", { tag: "View-only logins" });
    const signedIn = auth.require();
    const managers = "Only the account holder and admins (403 PERMISSION_DENIED for team members).";

    this.get(
      "/",
      {
        summary: "The client's view-only logins",
        description: `With the client's properties and the areas a login can be given. ${managers}`,
        response: { schema: viewersPageSchema },
      },
      signedIn,
      c.list,
    );
    this.get(
      "/suggest",
      {
        summary: "Suggest a free Login ID for a name",
        description: `<name>.<hotel>, made unique with -2, -3 … ${managers}`,
        query: SuggestLoginIdQueryDto,
        response: { schema: z.object({ loginId: z.string() }) },
      },
      signedIn,
      c.suggest,
    );
    this.post(
      "/",
      {
        summary: "Make a view-only login",
        description:
          "Login ID: an email (name@company.com) or <who>.<hotel>. A password left out is made by the server and is " +
          "in this answer only. The login sees every property and page (not Team management), changes nothing, and " +
          `gets no notifications. ${managers}`,
        body: CreateViewerDto,
        response: { status: 201, schema: viewerWithPasswordSchema },
        errors: { 400: "VIEWER_INVALID", 409: "VIEWER_LOGIN_ID_TAKEN, VIEWER_EMAIL_HAS_ACCOUNT, VIEWER_LIMIT" },
      },
      manageLimit,
      signedIn,
      c.create,
    );
    this.post(
      "/bulk",
      {
        summary: "Make several view-only logins at once",
        description:
          "Every row is checked first: when any has a problem nothing is made (`rejected`, `problems` by row). " +
          "`checkOnly` stops after the check. Then they are made one by one; `created` carries each password made by " +
          `the server (in this answer only), \`failed\` a row that failed meanwhile. ${managers}`,
        body: AddViewersDto,
        response: { schema: addViewersResultSchema },
        errors: { 400: "VIEWER_INVALID" },
      },
      manageLimit,
      signedIn,
      c.createMany,
    );
    this.post(
      "/:id/reset-password",
      {
        summary: "Change the password",
        description:
          "`password` typed (8+ characters), or left out for one made by the server (in this answer only). The old " +
          `one stops working and open sessions end. ${managers}`,
        params: ViewerParamsDto,
        body: ResetViewerPasswordDto,
        response: { schema: viewerWithPasswordSchema },
        errors: { 400: "VIEWER_INVALID", 404: "VIEWER_NOT_FOUND" },
      },
      manageLimit,
      signedIn,
      c.resetPassword,
    );
    this.patch(
      "/:id",
      {
        summary: "Switch a view-only login on or off, or change what it can see",
        description:
          "`enabled`: off ends its open sessions at once. `access`: { hids, areas } (null = all); open sessions end so " +
          `the menu matches at the next sign-in. ${managers}`,
        params: ViewerParamsDto,
        body: SetViewerEnabledDto,
        response: { schema: viewerSchema },
        errors: { 404: "VIEWER_NOT_FOUND" },
      },
      manageLimit,
      signedIn,
      c.setEnabled,
    );
    this.delete(
      "/:id",
      {
        summary: "Remove a view-only login",
        description: `Deletes the login and its Zucks_users row. ${managers}`,
        params: ViewerParamsDto,
        response: { schema: viewerSchema },
        errors: { 404: "VIEWER_NOT_FOUND" },
      },
      manageLimit,
      signedIn,
      c.remove,
    );
  }
}

/**
 * Everything the viewers module serves under /api/v1. The gateway (/viewer/proxy/<core|node>/…)
 * is a plain mount, not documented in OpenAPI: it answers whatever nexon or gian answer.
 */
export class ViewersRoutes extends BaseRoutes {
  constructor(
    c: ViewersController,
    auth: AuthenticateMiddleware,
    limits: { login: RequestHandler; manage: RequestHandler; gateway: RequestHandler; report: RequestHandler },
  ) {
    super();
    this.include(new ViewerSignInRoutes(c, limits.login, limits.report));
    this.include(new ViewerAccountsRoutes(c, auth, limits.manage));
    this.router.use("/viewer/proxy", limits.gateway, c.proxy);
  }
}
