/** The refresh cookie is only sent to the auth routes, never to the rest of the API. */
export const REFRESH_COOKIE_PATH = "/api/v1/auth";

/** Random bytes in a refresh token (256 bits). */
export const REFRESH_TOKEN_BYTES = 32;

/**
 * Two tabs refreshing at the same moment both present the same token. The loser of that
 * race gets a 401 instead of the whole session being revoked as a token theft.
 */
export const REFRESH_REUSE_GRACE_MS = 10_000;

/** Window for AUTH_LOGIN_MAX_ATTEMPTS. */
export const LOGIN_ATTEMPT_WINDOW_MS = 15 * 60_000;

/** Digits in an emailed login code. */
export const LOGIN_CODE_DIGITS = 6;

/** Window for AUTH_OTP_MAX_PER_HOUR. */
export const LOGIN_CODE_HOURLY_WINDOW_MS = 60 * 60_000;

/** Most sessions GET /auth/sessions lists (a user rarely has more than a few devices). */
export const MAX_LISTED_SESSIONS = 50;

/** Value of the `typ` claim in access tokens; anything else is rejected. */
export const ACCESS_TOKEN_TYPE = "access";

/**
 * SHA-256 of the password that every account made through Google sign-up used to start with. It became
 * public, so nobody can sign in with it or choose it any more, on any account (owner's decision,
 * 2026-12-30; before that it was kept on purpose). These hotels sign in with Google or with an emailed
 * code, or set their own password through "Forgot password". nexon refuses it too (user_usecase.py).
 */
export const RETIRED_STARTING_PASSWORD_SHA256 = "ff2bf8de8634636f31a0f31bb0e6ae860b4b1920c1645e330de1a24e3b270316";

/** What somebody who types the retired password is told, whatever the email: it reveals nothing. */
export const STARTING_PASSWORD_RETIRED =
  'This starting password no longer works. Sign in with Google, or set your own with "Forgot password".';

/** What somebody who chooses it as their new password is told. */
export const PASSWORD_PUBLICLY_KNOWN = "This password is publicly known. Please choose another one";
