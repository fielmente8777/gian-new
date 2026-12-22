import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AdminTeamController } from "../controllers/admin-team.controller.js";
import {
  AddTeamMemberDto,
  invitedMemberSchema,
  rolesSchema,
  teamListSchema,
  teamMemberSchema,
  TeamMemberParamsDto,
  UpdateTeamMemberDto,
} from "../dtos/admin-team.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

/** /api/v1/admin/team/*, tech and super admins only (team.manage). */
export class AdminTeamRoutes extends BaseRoutes {
  constructor(c: AdminTeamController, auth: AdminAuthenticateMiddleware) {
    super("/admin/team", { tag: "Admin team" });
    const manage = auth.require("team.manage");

    this.get("/", { summary: "Everyone on the team", response: { schema: teamListSchema } }, manage, c.list);
    this.get(
      "/roles",
      {
        summary: "The roles and every permission, in words",
        description:
          "Each role: who it is for, whether it has every permission and every client, and the permissions a new " +
          "person in it starts with. The tech role is only listed for the tech team.",
        response: { schema: rolesSchema },
      },
      manage,
      c.roles,
    );
    this.post(
      "/",
      {
        summary: "Add a staff member",
        description:
          "They can sign in with Google straight away, and get an invite email with the console's link and how to " +
          "sign in. Nobody can sign up without this step. `inviteSent` false: the email failed; resend it.",
        body: AddTeamMemberDto,
        response: { status: 201, schema: invitedMemberSchema },
        errors: { 409: "TEAM_MEMBER_EXISTS" },
      },
      manage,
      c.add,
    );
    this.post(
      "/:id/invite",
      {
        summary: "Email the invite again",
        description: "Same email as when they were added. Logged as team.invite_sent.",
        params: TeamMemberParamsDto,
        response: { schema: invitedMemberSchema },
        errors: { 404: "TEAM_MEMBER_NOT_FOUND", 409: "TEAM_MEMBER_DISABLED" },
      },
      manage,
      c.resendInvite,
    );
    this.patch(
      "/:id",
      {
        summary: "Change a staff member",
        description:
          "Role, status, name, advanced permissions or assigned properties. Disabling someone also ends their " +
          "sessions. Nobody can change their own role or status, and the team keeps at least two active tech or " +
          "super admins. Tech members are hidden from everyone who isn't tech (404), and only a tech gives the tech role.",
        params: TeamMemberParamsDto,
        body: UpdateTeamMemberDto,
        response: { schema: teamMemberSchema },
        errors: {
          403: "TECH_ONLY",
          404: "TEAM_MEMBER_NOT_FOUND",
          409: "CANNOT_CHANGE_OWN_ACCESS, SUPER_ADMIN_MINIMUM",
        },
      },
      manage,
      c.update,
    );
  }
}
