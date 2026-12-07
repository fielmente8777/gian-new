import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  TooManyRequestsError,
  UnauthorizedError,
} from "../../../shared/errors/http-errors.js";

// Stable codes: clients switch on `code`, never on the message.

export class MissingTokenError extends UnauthorizedError {
  constructor() {
    super("Authorization: Bearer <token> header is required", { code: "TOKEN_MISSING" });
  }
}

export class InvalidTokenError extends UnauthorizedError {
  constructor() {
    super("Token is invalid", { code: "TOKEN_INVALID" });
  }
}

export class TokenExpiredError extends UnauthorizedError {
  constructor() {
    super("Token has expired", { code: "TOKEN_EXPIRED" });
  }
}

export class InvalidCredentialsError extends UnauthorizedError {
  constructor(code = "INVALID_CREDENTIALS", message = "Invalid email or password") {
    super(message, { code });
  }
}

export class InvalidRefreshTokenError extends UnauthorizedError {
  constructor() {
    super("Session expired, please log in again", { code: "REFRESH_TOKEN_INVALID" });
  }
}

/**
 * Another refresh with the same cookie is finishing at this very moment (two tabs, or a page
 * reloaded mid-refresh). Nothing is wrong with the session: the cookie is kept and the client
 * tries again in a moment.
 */
export class RefreshInProgressError extends ConflictError {
  constructor() {
    super("The session is being renewed, please try again", { code: "REFRESH_IN_PROGRESS" });
  }
}

/** A refresh token was used twice: probably stolen. The whole session family is revoked. */
export class RefreshTokenReuseError extends UnauthorizedError {
  constructor() {
    super("Session revoked for security reasons, please log in again", { code: "REFRESH_TOKEN_REUSED" });
  }
}

export class InvalidGoogleTokenError extends UnauthorizedError {
  /** `reason`: a short, safe why (expired, for another app, email not verified), never the token */
  constructor(reason?: string) {
    super(reason ? `Google sign-in could not be verified: ${reason}` : "Google sign-in could not be verified", {
      code: "GOOGLE_TOKEN_INVALID",
      ...(reason ? { details: [{ field: "idToken", message: reason }] } : {}),
    });
  }
}

export class AccountInactiveError extends ForbiddenError {
  constructor() {
    super("Account inactive. Please contact admin.", { code: "ACCOUNT_INACTIVE" });
  }
}

/** The user document has no ndid, so no tenant can be put in the token. */
export class AccountNotReadyError extends ForbiddenError {
  constructor() {
    super("Account is not set up yet. Please contact support.", { code: "ACCOUNT_NOT_READY" });
  }
}

export class PermissionDeniedError extends ForbiddenError {
  constructor(permission: string) {
    super(`Missing permission: ${permission}`, { code: "PERMISSION_DENIED" });
  }
}

export class EmailTakenError extends ConflictError {
  constructor() {
    super("An account with this email already exists", { code: "EMAIL_TAKEN" });
  }
}

export class GoogleLoginDisabledError extends ServiceUnavailableError {
  constructor() {
    super("Google sign-in is not configured", { code: "GOOGLE_LOGIN_DISABLED" });
  }
}

// ── emailed codes (login, sign-up, password reset) ──────────────────────────

export class OtpInvalidError extends UnauthorizedError {
  constructor(readonly attemptsLeft: number) {
    super(`That code is not correct. ${attemptsLeft} ${attemptsLeft === 1 ? "attempt" : "attempts"} left.`, {
      code: "OTP_INVALID",
      details: [{ field: "code", message: "Code is not correct" }],
    });
  }
}

/** Unknown, used, expired, or meant for another step (a reset code sent to the login check). */
export class OtpExpiredError extends BadRequestError {
  constructor() {
    super("This code has expired or was already used. Please start again.", { code: "OTP_EXPIRED" });
  }
}

export class OtpAttemptsExceededError extends TooManyRequestsError {
  constructor() {
    super("Too many wrong codes. Please start again.", { code: "OTP_ATTEMPTS_EXCEEDED" });
  }
}

export class OtpResendUnavailableError extends TooManyRequestsError {
  constructor() {
    super("A new code cannot be sent yet. Wait a moment, or start again.", { code: "OTP_RESEND_UNAVAILABLE" });
  }
}

/** AUTH_OTP_MAX_PER_HOUR reached for this email address. */
export class OtpHourlyLimitError extends TooManyRequestsError {
  constructor() {
    super("Too many codes were sent to this email. Please try again in an hour.", { code: "OTP_HOURLY_LIMIT" });
  }
}

export class OtpSendFailedError extends ServiceUnavailableError {
  constructor(cause: unknown) {
    super("The code could not be emailed. Please try again.", { code: "OTP_SEND_FAILED", cause });
  }
}

export class SessionNotFoundError extends NotFoundError {
  constructor() {
    super("No active session with this id", { code: "SESSION_NOT_FOUND" });
  }
}
