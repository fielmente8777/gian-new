import { AppError } from "../../../shared/errors/app-error.js";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "../../../shared/errors/http-errors.js";

// Stable codes: the dashboard and the admin console switch on `code`, never on the message.

/** The gateway refused a request that would change something. */
export class ViewOnlyError extends ForbiddenError {
  constructor() {
    super("This login can only view. Ask the account owner to make changes.", { code: "VIEW_ONLY" });
  }
}

/** The login may see some properties / areas only, and this request is outside them. */
export class ViewerNoAccessError extends ForbiddenError {
  constructor() {
    super("This view-only login can't see this part of the dashboard.", { code: "VIEWER_NO_ACCESS" });
  }
}

export class ViewerLoginFailedError extends UnauthorizedError {
  constructor() {
    super("Wrong login ID or password", { code: "VIEWER_LOGIN_FAILED" });
  }
}

/** Switched off, removed, or its password was reset since this sign-in. */
export class ViewerSessionEndedError extends UnauthorizedError {
  constructor() {
    super("This view-only session has ended. Please sign in again.", { code: "VIEWER_SESSION_ENDED" });
  }
}

export class ViewerNotFoundError extends NotFoundError {
  constructor() {
    super("This view-only login does not exist", { code: "VIEWER_NOT_FOUND" });
  }
}

export class LoginIdTakenError extends ConflictError {
  constructor(loginId: string) {
    super(`The login ID ${loginId} is already used. Pick another one.`, { code: "VIEWER_LOGIN_ID_TAKEN" });
  }
}

/**
 * An email Login ID that is already an Eazotel account (an owner or a team member signs in with
 * it). The sign-in page tries the normal sign-in first, so the two would be mixed up.
 */
export class LoginIdHasAccountError extends ConflictError {
  constructor(loginId: string) {
    super(
      `${loginId} already signs in to Eazotel with its own account. Use another email or a login ID such as name.hotel.`,
      { code: "VIEWER_EMAIL_HAS_ACCOUNT" },
    );
  }
}

export class ViewerInvalidError extends BadRequestError {
  constructor(message: string) {
    super(message, { code: "VIEWER_INVALID" });
  }
}

export class TooManyViewersError extends ConflictError {
  constructor(max: number) {
    super(`A client can have at most ${max} view-only logins. Remove one first.`, { code: "VIEWER_LIMIT" });
  }
}

/** Only the account holder and admins manage view-only logins in the hotel dashboard. */
export class ViewerManageDeniedError extends ForbiddenError {
  constructor() {
    super("Only the account owner or an admin can manage view-only logins", { code: "PERMISSION_DENIED" });
  }
}

/**
 * The login is stored, but nexon / gian can't find its account: gian-new and they are reading
 * different databases (e.g. a local gian-new still on an old cluster). Signing in is refused,
 * so the dashboard never opens an empty account (which looks like a new one to onboard).
 */
export class ViewerNotVisibleError extends AppError {
  constructor() {
    super(
      503,
      "VIEWER_NOT_VISIBLE",
      "This view-only login can't open the dashboard yet: the dashboard service can't find it. Ask Eazotel support.",
    );
  }
}

export class ViewerUpstreamError extends AppError {
  constructor() {
    super(502, "VIEWER_UPSTREAM_FAILED", "The dashboard service did not answer. Please try again.");
  }
}
