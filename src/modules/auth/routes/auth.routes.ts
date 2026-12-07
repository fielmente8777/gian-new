import { z } from "zod";
import type { RequestHandler } from "express";

import type { HeaderDoc } from "../../../shared/docs/route-doc.js";
import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthController } from "../controllers/auth.controller.js";
import {
  meResponseSchema,
  pendingLoginSchema,
  resetCodeSchema,
  sessionListSchema,
  sessionResponseSchema,
} from "../dtos/auth-response.dto.js";
import { ChangePasswordDto } from "../dtos/change-password.dto.js";
import { GoogleLoginDto } from "../dtos/google-login.dto.js";
import {
  RequestCodeDto,
  ResendCodeDto,
  ResetPasswordDto,
  SessionParamsDto,
  VerifyCodeDto,
} from "../dtos/login-code.dto.js";
import { LoginDto } from "../dtos/login.dto.js";
import { RefreshDto } from "../dtos/refresh.dto.js";
import { RegisterDto } from "../dtos/register.dto.js";
import type { AuthenticateMiddleware } from "../middlewares/authenticate.middleware.js";

const CLIENT_HEADERS: HeaderDoc[] = [
  {
    name: "X-Client-Platform",
    description: "`android` / `ios` from the mobile app: the refresh token comes in the body instead of a cookie",
    enum: ["web", "android", "ios"],
  },
  { name: "X-Device-Id", description: "stable id of the phone, stored with the session" },
];

const SESSION = { schema: sessionResponseSchema, description: "Signed in. Web: refresh token set as httpOnly cookie" };
const PENDING = {
  schema: pendingLoginSchema,
  description: "A 6-digit code was emailed. No session yet: send `challengeId` + `code` to POST /auth/otp/verify",
};
const CODE_ERRORS = { 429: "OTP_HOURLY_LIMIT", 503: "OTP_SEND_FAILED" };
/** password and Google: a session at once, or a code first when AUTH_LOGIN_CODE_METHODS lists the method */
const SESSION_OR_PENDING = {
  schema: z.union([sessionResponseSchema, pendingLoginSchema]),
  description:
    "Signed in (`accessToken`; web: refresh token set as httpOnly cookie). Only when the server's " +
    "AUTH_LOGIN_CODE_METHODS lists this method: `challengeId` instead, finish at POST /auth/otp/verify",
};

/** Middlewares for the routes, built by AuthModule. */
export interface AuthRouteLimits {
  /** failed logins per IP + email (wrong passwords) */
  login: RequestHandler;
  /** every code request per IP + email (codes, sign-ups, resets) */
  codes: RequestHandler;
  /** wrong codes per IP (on top of the per-challenge attempt limit) */
  verify: RequestHandler;
}

/** /api/v1/auth/* (dashboard and mobile app) */
export class AuthRoutes extends BaseRoutes {
  constructor(c: AuthController, auth: AuthenticateMiddleware, limits: AuthRouteLimits) {
    super("/auth", { tag: "Auth" });

    // ── step 1: prove who you are; a code is emailed ────────────────────────
    this.post(
      "/login",
      {
        summary: "Sign in with email and password",
        description:
          "A right password signs in at once. (If AUTH_LOGIN_CODE_METHODS includes `password`, it emails a 6-digit " +
          "code instead and the session starts at POST /auth/otp/verify.) Tell the two answers apart by " +
          "`accessToken` vs `challengeId`.",
        body: LoginDto,
        response: SESSION_OR_PENDING,
        errors: { 401: "INVALID_CREDENTIALS", 403: "ACCOUNT_INACTIVE, ACCOUNT_NOT_READY", ...CODE_ERRORS },
      },
      limits.login,
      c.login,
    );
    this.post(
      "/otp/request",
      {
        summary: "Sign in without a password: email me a code",
        description:
          "Emails a 6-digit code to the account. The answer is the same whether or not the email has an account, " +
          "so it cannot be used to find out who is a client.",
        body: RequestCodeDto,
        response: PENDING,
        errors: CODE_ERRORS,
      },
      limits.codes,
      c.requestCode,
    );
    this.post(
      "/google",
      {
        summary: "Sign in with Google",
        description:
          "Send the Google ID token (web button `credential`, or Android Credential Manager with `serverClientId` = web client id). " +
          "Signs in at once; an unknown email becomes a new owner account (201). (If AUTH_LOGIN_CODE_METHODS includes " +
          "`google`, a code is emailed first.) A verified @eazotel.com / @fielmente.com email signs in as staff. " +
          "GOOGLE_TOKEN_INVALID carries the reason in `details`.",
        body: GoogleLoginDto,
        response: SESSION_OR_PENDING,
        errors: {
          401: "GOOGLE_TOKEN_INVALID",
          403: "ACCOUNT_INACTIVE, ACCOUNT_NOT_READY",
          429: "OTP_HOURLY_LIMIT",
          503: "GOOGLE_LOGIN_DISABLED, OTP_SEND_FAILED",
        },
      },
      limits.codes,
      c.loginWithGoogle,
    );
    this.post(
      "/register",
      {
        summary: "Step 1: sign up a new hotel account (owner)",
        description:
          "Emails a code to confirm the address. The owner account (full access, new ndid) is created only when " +
          "the code is entered at POST /auth/otp/verify, which answers 201.",
        body: RegisterDto,
        response: PENDING,
        errors: { 409: "EMAIL_TAKEN", ...CODE_ERRORS },
      },
      limits.codes,
      c.register,
    );
    this.post(
      "/otp/resend",
      {
        summary: "Email a new code",
        description: "The old code stops working. Wrong attempts already made still count.",
        body: ResendCodeDto,
        response: PENDING,
        errors: { 400: "OTP_EXPIRED", 429: "OTP_RESEND_UNAVAILABLE, OTP_HOURLY_LIMIT", 503: "OTP_SEND_FAILED" },
      },
      limits.codes,
      c.resendCode,
    );

    // ── step 2: the code starts the session ─────────────────────────────────
    this.post(
      "/otp/verify",
      {
        summary: "Step 2: enter the emailed code",
        description:
          "Starts the session: returns the access token and sets the httpOnly refresh cookie (mobile: refresh token " +
          "in the body). 201 when the code created the account.",
        body: VerifyCodeDto,
        headers: CLIENT_HEADERS,
        response: SESSION,
        errors: {
          400: "OTP_EXPIRED",
          401: "OTP_INVALID",
          403: "ACCOUNT_INACTIVE, ACCOUNT_NOT_READY",
          409: "EMAIL_TAKEN",
          429: "OTP_ATTEMPTS_EXCEEDED",
        },
      },
      limits.verify,
      c.verifyCode,
    );

    // ── forgotten password ─────────────────────────────────────────────────
    this.post(
      "/password/forgot",
      {
        summary: "Forgot password: email a reset code",
        description: "Same answer whether or not the email has an account.",
        body: RequestCodeDto,
        response: { schema: resetCodeSchema },
        errors: CODE_ERRORS,
      },
      limits.codes,
      c.forgotPassword,
    );
    this.post(
      "/password/forgot/resend",
      {
        summary: "Email a new reset code",
        body: ResendCodeDto,
        response: { schema: resetCodeSchema },
        errors: { 400: "OTP_EXPIRED", 429: "OTP_RESEND_UNAVAILABLE, OTP_HOURLY_LIMIT", 503: "OTP_SEND_FAILED" },
      },
      limits.codes,
      c.resendResetCode,
    );
    this.post(
      "/password/reset",
      {
        summary: "Set a new password with the reset code",
        description: "Every device is signed out. Sign in again with the new password.",
        body: ResetPasswordDto,
        response: { status: 204 },
        errors: {
          400: "OTP_EXPIRED",
          401: "OTP_INVALID",
          403: "ACCOUNT_INACTIVE",
          429: "OTP_ATTEMPTS_EXCEEDED",
        },
      },
      limits.verify,
      c.resetPassword,
    );

    // ── sessions ───────────────────────────────────────────────────────────
    this.post(
      "/refresh",
      {
        summary: "Get a new access token",
        description:
          "Web: send nothing, the cookie is used and rotated. Mobile: send `{ refreshToken }`, get the new one in the body. " +
          "No code is needed.",
        body: RefreshDto,
        refreshCookie: true,
        headers: CLIENT_HEADERS,
        response: { schema: sessionResponseSchema },
        errors: {
          401: "REFRESH_TOKEN_INVALID, REFRESH_TOKEN_REUSED (session revoked)",
          403: "ACCOUNT_INACTIVE",
          409: "REFRESH_IN_PROGRESS (retry in a moment)",
        },
      },
      c.refresh,
    );
    this.post(
      "/logout",
      { summary: "Log out this device", body: RefreshDto, refreshCookie: true, response: { status: 204 } },
      c.logout,
    );
    this.post(
      "/logout-all",
      {
        summary: "Log out of every device, this one included",
        description: "Access tokens already handed out keep working until they expire (15 minutes).",
        response: { status: 204 },
        errors: { 403: "NOT_ALLOWED_WHILE_SWITCHED" },
      },
      auth.require(),
      c.logoutAll,
    );
    this.get(
      "/sessions",
      {
        summary: "Devices you are signed in on",
        response: { schema: sessionListSchema },
        errors: { 403: "NOT_ALLOWED_WHILE_SWITCHED" },
      },
      auth.require(),
      c.listSessions,
    );
    this.delete(
      "/sessions/:sessionId",
      {
        summary: "Sign one device out",
        params: SessionParamsDto,
        response: { status: 204 },
        errors: { 403: "NOT_ALLOWED_WHILE_SWITCHED", 404: "SESSION_NOT_FOUND" },
      },
      auth.require(),
      c.endSession,
    );

    // ── the signed-in user ─────────────────────────────────────────────────
    this.get("/me", { summary: "The signed-in user", response: { schema: meResponseSchema } }, auth.require(), c.me);
    this.post(
      "/password",
      {
        summary: "Change password",
        description: "Other devices are logged out; this one stays signed in.",
        body: ChangePasswordDto,
        response: { status: 204 },
        errors: { 401: "CURRENT_PASSWORD_INVALID", 403: "NOT_ALLOWED_WHILE_SWITCHED" },
      },
      auth.require(),
      c.changePassword,
    );
    this.post(
      "/legacy/exchange",
      {
        summary: "Swap an old nexon token for a new session",
        description:
          "Call with the old token as Bearer. Lets the current dashboard and app move to the new tokens without a new login.",
        headers: CLIENT_HEADERS,
        response: SESSION,
        errors: { 400: "NOT_A_LEGACY_TOKEN" },
      },
      auth.require(),
      c.exchangeLegacyToken,
    );
  }
}
