import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../../shared/errors/http-errors.js";

// Stable codes: the admin console and the dashboard switch on `code`, never on the message.

export class TeamMemberNotFoundError extends NotFoundError {
  constructor() {
    super("This person is not on the client's team", { code: "TEAM_MEMBER_NOT_FOUND" });
  }
}

/** Admins (the account holder and co-owners) see everything; they are managed in the hotel dashboard. */
export class TeamMemberIsAdminError extends ConflictError {
  constructor() {
    super("The account holder and admins can't be changed or removed here", { code: "TEAM_MEMBER_IS_ADMIN" });
  }
}

export class TeamMemberOutOfScopeError extends ForbiddenError {
  constructor(action: "remove" | "change" = "remove") {
    super(`This person also works on properties you are not assigned to, so you can't ${action} them`, {
      code: "TEAM_MEMBER_OUT_OF_SCOPE",
    });
  }
}

/** Your own name, phone and password are changed in your profile, never from the team list. */
export class TeamMemberIsSelfError extends ConflictError {
  constructor() {
    super("You can't change or remove yourself from the team list", { code: "TEAM_MEMBER_IS_SELF" });
  }
}

export class TeamMemberInvalidError extends BadRequestError {
  constructor(message: string) {
    super(message, { code: "TEAM_MEMBER_INVALID" });
  }
}

/** Adding (or widening) this person would go past the users the hotel's plan pays for. */
export class TeamSeatsFullError extends ConflictError {
  constructor(message: string, kind: "full" | "front_desk", allowed: number, used: number) {
    super(message, { code: "TEAM_SEATS_FULL", details: [{ field: kind, message: `${used} of ${allowed} in use` }] });
  }
}

/** The dashboard user may not manage the team (not an admin, no "Team management" access). */
export class TeamManageDeniedError extends ForbiddenError {
  constructor() {
    super("You can't manage this account's team", { code: "PERMISSION_DENIED" });
  }
}
