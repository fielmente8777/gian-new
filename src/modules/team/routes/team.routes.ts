import type { RequestHandler } from "express";
import { z } from "zod";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { TeamController } from "../controllers/team.controller.js";
import {
  ActivityListQueryDto,
  AddMembersDto,
  addMembersResultSchema,
  addOptionsSchema,
  activityPageSchema,
  ReportActivityDto,
  teamDirectorySchema,
  TeamMemberIdDto,
  teamMemberSchema,
  teamPageSchema,
  seatsSchema,
  UpdateMemberDto,
  WelcomeEmailDto,
  welcomeOutcomeSchema,
} from "../dtos/team.dto.js";

/** /api/v1/team/*: the hotel dashboard's team welcome email and activity log. */
export class TeamRoutes extends BaseRoutes {
  constructor(c: TeamController, auth: AuthenticateMiddleware, limits: { welcome: RequestHandler; report: RequestHandler; add: RequestHandler; change: RequestHandler }) {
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
      "/members/options",
      {
        summary: "What the signed-in user may give a new team member",
        description:
          "Admins: every property and area. A team member with Team management: only their own properties, and only " +
          "the areas they have themselves.",
        response: { schema: addOptionsSchema },
        errors: { 403: "PERMISSION_DENIED" },
      },
      signedIn,
      c.addOptions,
    );
    this.post(
      "/members",
      {
        summary: "Add one or many team members (the dashboard's Add several table)",
        description:
          "Every row is checked first; any problem and nothing is saved (`rejected`, a message per row and field). " +
          "Members are stored exactly like nexon's /user/create. Each gets the sign-in email (queued; gian sends it). " +
          "`checkOnly` only checks. At most 100 rows.",
        body: AddMembersDto,
        response: { schema: addMembersResultSchema },
        errors: { 400: "TEAM_MEMBER_INVALID", 403: "PERMISSION_DENIED", 409: "TEAM_SEATS_FULL" },
      },
      limits.add,
      signedIn,
      c.addMembers,
    );
    this.get(
      "/directory",
      {
        summary: "Who is on the account's team (names only), for any signed-in user",
        description:
          "Names, emails, phones and properties of everyone on the account, for showing who a lead, call or " +
          "booking belongs to. No access areas: managing the team uses GET /team/members. View-only logins " +
          "are left out.",
        response: { schema: teamDirectorySchema },
      },
      signedIn,
      c.directory,
    );
    this.get(
      "/members",
      {
        summary: "The account's team, for the dashboard's team page",
        description:
          "Everyone on the account (view-only logins are on their own screen), never a password hash, with what the " +
          "signed-in user may give (`properties`, `areas`) and do to each person (`canEdit`, `canRemove`). A team " +
          "member with Team management sees each person's properties only where they work themselves. Admins and " +
          "users with Team management.",
        response: { schema: teamPageSchema },
        errors: { 403: "PERMISSION_DENIED" },
      },
      signedIn,
      c.listMembers,
    );
    this.get(
      "/seats",
      {
        summary: "Users the plan pays for, next to users on the team",
        description:
          "Full users (the account holder counted) and front-desk users (only Front desk and Reservation desk). " +
          "`enforced` false = nothing is limited (trial, no plan bought on the plans page, or the plan ended). " +
          "allowed -1 = unlimited. Admins and users with Team management.",
        response: { schema: seatsSchema },
        errors: { 403: "PERMISSION_DENIED" },
      },
      signedIn,
      c.seats,
    );
    this.patch(
      "/members/:id",
      {
        summary: "Change a team member's name, phone, password or access",
        description:
          "Only team members: never the account holder, an admin or yourself. A team member with Team management " +
          "changes only people whose every property is one of theirs, and gives only areas they have. A new " +
          "password signs the person out on every device. Areas the caller can't give stay as they were. Turning " +
          "a front-desk user into a full user needs a free full-user place (TEAM_SEATS_FULL). Written to the activity log.",
        params: TeamMemberIdDto,
        body: UpdateMemberDto,
        response: { schema: teamMemberSchema },
        errors: {
          400: "TEAM_MEMBER_INVALID",
          403: "PERMISSION_DENIED | TEAM_MEMBER_OUT_OF_SCOPE",
          404: "TEAM_MEMBER_NOT_FOUND",
          409: "TEAM_MEMBER_IS_ADMIN | TEAM_MEMBER_IS_SELF | TEAM_SEATS_FULL",
        },
      },
      limits.change,
      signedIn,
      c.updateMember,
    );
    this.delete(
      "/members/:id",
      {
        summary: "Remove a team member",
        description:
          "Same limits as changing one. The person is signed out on every device and can no longer sign in. " +
          "Written to the activity log. Answers the removed person.",
        params: TeamMemberIdDto,
        response: { schema: teamMemberSchema },
        errors: {
          403: "PERMISSION_DENIED | TEAM_MEMBER_OUT_OF_SCOPE",
          404: "TEAM_MEMBER_NOT_FOUND",
          409: "TEAM_MEMBER_IS_ADMIN | TEAM_MEMBER_IS_SELF",
        },
      },
      limits.change,
      signedIn,
      c.removeMember,
    );
    this.get(
      "/activity",
      {
        summary: "The account's activity log, newest first",
        description:
          "Only what the hotel's own team did: lines by Eazotel staff (the admin console, or staff inside the " +
          "account) are left out; those are for the admin console. `member` = one person. Admins and users with " +
          "Team management. Page with `before`=`nextCursor`.",
        query: ActivityListQueryDto,
        response: { schema: activityPageSchema },
        errors: { 403: "PERMISSION_DENIED" },
      },
      signedIn,
      c.activity,
    );
  }
}
