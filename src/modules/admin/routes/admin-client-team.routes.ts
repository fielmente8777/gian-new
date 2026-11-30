import { z } from "zod";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AdminClientTeamController } from "../controllers/admin-client-team.controller.js";
import {
  AddTeamMembersDto,
  addTeamMembersSchema,
  ClientActivityQueryDto,
  clientActivitySchema,
  clientTeamPageSchema,
  ClientTeamMemberParamsDto,
  SendWelcomeDto,
  teamMemberSchema,
  UpdateTeamMemberDto,
  welcomeOutcomeSchema,
} from "../dtos/admin-client-team.dto.js";
import { ClientParamsDto } from "../dtos/admin-clients.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

/**
 * /api/v1/admin/clients/:ndid/team and /activity. Members are written into Zucks_users in the
 * same shape nexon's /user/create writes, so the hotel dashboard shows and edits them as usual.
 */
export class AdminClientTeamRoutes extends BaseRoutes {
  constructor(c: AdminClientTeamController, auth: AdminAuthenticateMiddleware) {
    super("/admin/clients", { tag: "Admin clients" });
    const errors = { 404: "CLIENT_NOT_FOUND, TEAM_MEMBER_NOT_FOUND", 409: "TEAM_MEMBER_IS_ADMIN" };

    this.get(
      "/:ndid/team",
      {
        summary: "A client's dashboard team",
        description:
          "Every dashboard user, owner first, with their properties, access areas and welcome email state. `properties` " +
          "and `areas` are what this staff member can give.",
        params: ClientParamsDto,
        response: { schema: clientTeamPageSchema },
        errors: { 404: "CLIENT_NOT_FOUND" },
      },
      auth.require("clients.view"),
      c.page,
    );
    this.post(
      "/:ndid/team",
      {
        summary: "Add one or many team members",
        description:
          "Every row is checked first (name, email free and not repeated, phone, password of 8+ characters, at least " +
          "one of the client's properties with at least one area). Any problem: nothing is saved and `rejected` is " +
          "true, with a message per row and field. Then one person at a time is saved; each gets the sign-in email " +
          "(without the password) in the background, one email every few seconds. `checkOnly` only checks. Logged per person.",
        params: ClientParamsDto,
        body: AddTeamMembersDto,
        response: { schema: addTeamMembersSchema },
        errors: { 400: "TEAM_MEMBER_INVALID", 404: "CLIENT_NOT_FOUND" },
      },
      auth.require("clients.team"),
      c.add,
    );
    this.patch(
      "/:ndid/team/:userId",
      {
        summary: "Change a team member's name, phone, password or access",
        description: "Properties the staff member is not assigned to are kept as they are. Logged (never the password).",
        params: ClientTeamMemberParamsDto,
        body: UpdateTeamMemberDto,
        response: { schema: teamMemberSchema },
        errors: { ...errors, 400: "TEAM_MEMBER_INVALID" },
      },
      auth.require("clients.team"),
      c.update,
    );
    this.delete(
      "/:ndid/team/:userId",
      {
        summary: "Remove a team member",
        description: "Deletes their login. Never the account holder or an admin. Logged.",
        params: ClientTeamMemberParamsDto,
        response: { schema: z.object({ removed: z.boolean() }) },
        errors: { ...errors, 403: "TEAM_MEMBER_OUT_OF_SCOPE" },
      },
      auth.require("clients.team"),
      c.remove,
    );
    this.post(
      "/:ndid/team/:userId/welcome-email",
      {
        summary: "Send (or resend) the sign-in email",
        description:
          "Claimed first, so it never goes out twice; `resend` after 2 minutes. outcome: queued | already_queued | " +
          "already_sent | cooldown | busy.",
        params: ClientTeamMemberParamsDto,
        body: SendWelcomeDto,
        response: { schema: welcomeOutcomeSchema },
        errors,
      },
      auth.require("clients.team"),
      c.sendWelcome,
    );
    this.get(
      "/:ndid/activity",
      {
        summary: "Everything that happened in a client's account",
        description:
          "Staff actions from the audit log and what the hotel's own users did in the dashboard, newest first. " +
          "`who`: all | staff | hotel. Page with `before`=`nextCursor`.",
        params: ClientParamsDto,
        query: ClientActivityQueryDto,
        response: { schema: clientActivitySchema },
        errors: { 404: "CLIENT_NOT_FOUND" },
      },
      auth.require("clients.view"),
      c.activity,
    );
  }
}
