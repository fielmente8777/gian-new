import type { RequestHandler } from "express";
import { z } from "zod";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { TeamController } from "../controllers/team.controller.js";
import {
  ActivityListQueryDto,
  activityPageSchema,
  ReportActivityDto,
  WelcomeEmailDto,
  welcomeOutcomeSchema,
} from "../dtos/team.dto.js";

/** /api/v1/team/*: the hotel dashboard's team welcome email and activity log. */
export class TeamRoutes extends BaseRoutes {
  constructor(c: TeamController, auth: AuthenticateMiddleware, limits: { welcome: RequestHandler; report: RequestHandler }) {
    super("/team", { tag: "Team" });
    const signedIn = auth.require();

    this.post(
      "/welcome-email",
      {
        summary: "Email a team member that their dashboard account is ready",
        description:
          "Called by the dashboard right after nexon's /user/create. Names the sign-in link and the login email, never " +
          "the password. Sent in the background, one email at a time, and only once (resend: true after 2 minutes). " +
          "Only admins and users with Team management. outcome: queued | already_queued | already_sent | cooldown | busy.",
        body: WelcomeEmailDto,
        response: { schema: welcomeOutcomeSchema },
        errors: { 403: "PERMISSION_DENIED", 404: "TEAM_MEMBER_NOT_FOUND", 409: "TEAM_MEMBER_IS_ADMIN" },
      },
      limits.welcome,
      signedIn,
      c.welcomeEmail,
    );
    this.post(
      "/activity",
      {
        summary: "Record what a dashboard user did",
        description:
          "Up to 20 events per call, sent by the dashboard after an action worked. The account, the user and the IP " +
          "come from the token and the request, never from the body.",
        body: ReportActivityDto,
        response: { schema: z.object({ recorded: z.number().int() }) },
      },
      limits.report,
      signedIn,
      c.report,
    );
    this.get(
      "/activity",
      {
        summary: "The account's activity log, newest first",
        description: "Admins and users with Team management. Page with `before`=`nextCursor`.",
        query: ActivityListQueryDto,
        response: { schema: activityPageSchema },
        errors: { 403: "PERMISSION_DENIED" },
      },
      signedIn,
      c.activity,
    );
  }
}
