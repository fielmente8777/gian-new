import type { Request, Response } from "express";

import { BadRequestError, ForbiddenError } from "../../../shared/errors/http-errors.js";
import { BaseController } from "../../../shared/http/base-controller.js";
import { RequestClient } from "../../../shared/http/request-client.js";
import type { UserRecord } from "../../users/index.js";
import {
  AuthUserDto,
  PendingLoginDto,
  ResetCodeDto,
  SessionListDto,
  SessionResponseDto,
  type SessionResponse,
} from "../dtos/auth-response.dto.js";
import type { ChangePasswordBody } from "../dtos/change-password.dto.js";
import type { GoogleLoginBody } from "../dtos/google-login.dto.js";
import type {
  RequestCodeBody,
  ResendCodeBody,
  ResetPasswordBody,
  SessionParams,
  VerifyCodeBody,
} from "../dtos/login-code.dto.js";
import type { LoginInput } from "../dtos/login.dto.js";
import type { RefreshBody } from "../dtos/refresh.dto.js";
import type { RegisterBody } from "../dtos/register.dto.js";
import { InvalidRefreshTokenError, RefreshInProgressError } from "../errors/auth.errors.js";
import type { AuthService } from "../services/auth.service.js";
import type { LoginFlowService } from "../services/login-flow.service.js";
import type { SessionService } from "../services/session.service.js";
import type { StaffPolicy } from "../services/staff.policy.js";
import { AuthContext } from "../types/auth-context.js";
import type { RefreshCookie } from "./refresh-cookie.js";

/**
 * /api/v1/auth/*, for the dashboard (browser) and the mobile app.
 *
 * Signing in is two steps: step 1 (password, Google, or "email me a code") answers with a
 * `challengeId` and emails a code; step 2 (`/otp/verify`) checks the code and starts the
 * session. The refresh token travels in an httpOnly cookie for browsers, and in the JSON body
 * for native apps (`X-Client-Platform: android | ios`); it always goes back the way it came.
 * Bodies are already validated by the route's DTO when a method runs.
 */
export class AuthController extends BaseController {
  constructor(
    private readonly auth: AuthService,
    private readonly flow: LoginFlowService,
    private readonly sessions: SessionService,
    private readonly cookie: RefreshCookie,
    /** Eazotel and Fielmente emails: the code only when AUTH_STAFF_CODE_METHODS asks for it */
    private readonly staffPolicy: Pick<StaffPolicy, "needsCode" | "passwordIsStaff">,
    /** sign-in methods that also need the emailed code (AUTH_LOGIN_CODE_METHODS) */
    private readonly codeMethods: ReadonlySet<"password" | "google"> = new Set(),
  ) {
    super();
  }

  // ── step 1 ──────────────────────────────────────────────────────────────

  /**
   * A right password signs in at once (a session), or emails a code when a setting asks for one
   * (AUTH_LOGIN_CODE_METHODS for everyone, AUTH_STAFF_CODE_METHODS for Eazotel and Fielmente).
   * A staff-domain password is staff (sees the clients) unless AUTH_STAFF_CODE_METHODS asks for the code.
   */
  async login(req: Request, res: Response): Promise<void> {
    const client = RequestClient.of(req);
    const input = req.body as LoginInput;
    if (this.codeMethods.has("password") || this.staffPolicy.needsCode(input.email, "password")) {
      this.ok(res, PendingLoginDto.from(await this.flow.startWithPassword(input, client)));
      return;
    }
    const { user } = await this.auth.loginWithPassword(input, client);
    this.ok(res, await this.startSession(req, res, user, this.staffPolicy.passwordIsStaff(user.email)));
  }

  async requestCode(req: Request, res: Response): Promise<void> {
    const { email } = req.body as RequestCodeBody;
    this.ok(res, PendingLoginDto.from(await this.flow.startWithCode(email, RequestClient.of(req))));
  }

  /**
   * Google already proved the person owns the address: a session at once (a new email becomes a
   * new owner account, 201), or an emailed code when a setting asks for one. A verified Google
   * sign-in on a staff domain is staff.
   */
  async loginWithGoogle(req: Request, res: Response): Promise<void> {
    const client = RequestClient.of(req);
    const input = req.body as GoogleLoginBody;
    if (this.codeMethods.has("google") || this.staffPolicy.needsCode(await this.flow.googleEmail(input), "google")) {
      this.ok(res, PendingLoginDto.from(await this.flow.startWithGoogle(input, client)));
      return;
    }
    const { user, staff, created } = await this.auth.loginWithGoogle(input, client);
    const body = await this.startSession(req, res, user, staff);
    if (created) this.created(res, body);
    else this.ok(res, body);
  }

  async register(req: Request, res: Response): Promise<void> {
    this.ok(res, PendingLoginDto.from(await this.flow.startSignup(req.body as RegisterBody, RequestClient.of(req))));
  }

  async resendCode(req: Request, res: Response): Promise<void> {
    const { challengeId } = req.body as ResendCodeBody;
    this.ok(res, PendingLoginDto.from(await this.flow.resendLoginCode(challengeId)));
  }

  // ── step 2 ──────────────────────────────────────────────────────────────

  /** The right code starts the session: 201 when it also created the account, else 200. */
  async verifyCode(req: Request, res: Response): Promise<void> {
    const { challengeId, code } = req.body as VerifyCodeBody;
    const { user, staff, created } = await this.flow.complete(challengeId, code, RequestClient.of(req));
    const body = await this.startSession(req, res, user, staff);
    if (created) this.created(res, body);
    else this.ok(res, body);
  }

  // ── forgotten password ──────────────────────────────────────────────────

  async forgotPassword(req: Request, res: Response): Promise<void> {
    const { email } = req.body as RequestCodeBody;
    this.ok(res, ResetCodeDto.from(await this.flow.startPasswordReset(email, RequestClient.of(req))));
  }

  async resendResetCode(req: Request, res: Response): Promise<void> {
    const { challengeId } = req.body as ResendCodeBody;
    this.ok(res, ResetCodeDto.from(await this.flow.resendResetCode(challengeId)));
  }

  /** Every device is signed out, this browser too: the person signs in with the new password. */
  async resetPassword(req: Request, res: Response): Promise<void> {
    const { challengeId, code, newPassword } = req.body as ResetPasswordBody;
    await this.flow.completePasswordReset(challengeId, code, newPassword, RequestClient.of(req));
    this.cookie.clear(res);
    this.noContent(res);
  }

  // ── sessions ────────────────────────────────────────────────────────────

  /** New access token + rotated refresh token. A failed refresh also clears the cookie. */
  async refresh(req: Request, res: Response): Promise<void> {
    const { token, fromBody } = this.readRefreshToken(req);
    if (!token) throw new InvalidRefreshTokenError();
    try {
      const { session, user, staff } = await this.sessions.refresh(token, RequestClient.of(req));
      if (!fromBody) this.cookie.write(res, session.refreshToken);
      this.ok(res, SessionResponseDto.from(session, user, { includeRefreshToken: fromBody, isStaff: staff }));
    } catch (error) {
      // a refresh racing another keeps its cookie: the session is fine, the client retries
      if (!fromBody && !(error instanceof RefreshInProgressError)) this.cookie.clear(res);
      throw error;
    }
  }

  async logout(req: Request, res: Response): Promise<void> {
    const { token, fromBody } = this.readRefreshToken(req);
    if (token) await this.sessions.end(token);
    if (!fromBody) this.cookie.clear(res);
    this.noContent(res);
  }

  async logoutAll(req: Request, res: Response): Promise<void> {
    const context = AuthController.ownContext(req);
    await this.sessions.endAll(context.userId, "logout_all");
    this.cookie.clear(res);
    this.noContent(res);
  }

  async listSessions(req: Request, res: Response): Promise<void> {
    const context = AuthController.ownContext(req);
    this.ok(res, SessionListDto.from(await this.sessions.list(context.userId, context.sessionId)));
  }

  async endSession(req: Request, res: Response): Promise<void> {
    const context = AuthController.ownContext(req);
    const { sessionId } = req.params as SessionParams;
    await this.sessions.endOne(context.userId, sessionId);
    if (sessionId === context.sessionId) this.cookie.clear(res);
    this.noContent(res);
  }

  // ── the signed-in user ──────────────────────────────────────────────────

  async me(req: Request, res: Response): Promise<void> {
    const context = AuthContext.of(req);
    const user = await this.auth.getUser(context.userId);
    this.ok(res, AuthUserDto.me(user, context));
  }

  /** Other devices are logged out; this one stays logged in. */
  async changePassword(req: Request, res: Response): Promise<void> {
    const context = AuthController.ownContext(req);
    const { currentPassword, newPassword } = req.body as ChangePasswordBody;
    await this.auth.changePassword(context.userId, currentPassword, newPassword, context.sessionId);
    this.noContent(res);
  }

  /** Turns an old nexon token into a new session, so a logged-in user moves over without typing a password. */
  async exchangeLegacyToken(req: Request, res: Response): Promise<void> {
    const context = AuthContext.of(req);
    if (context.source !== "legacy") {
      throw new BadRequestError("Only an old nexon token can be exchanged", { code: "NOT_A_LEGACY_TOKEN" });
    }
    const user = await this.auth.getUser(context.userId);
    this.ok(res, await this.startSession(req, res, user, false));
  }

  private async startSession(req: Request, res: Response, user: UserRecord, staff: boolean): Promise<SessionResponse> {
    const client = RequestClient.of(req);
    const session = await this.sessions.start(user, client, { staff });
    const native = RequestClient.isNative(client.platform);
    if (!native) this.cookie.write(res, session.refreshToken);
    return SessionResponseDto.from(session, user, { includeRefreshToken: native, isStaff: staff });
  }

  private readRefreshToken(req: Request): { token: string | undefined; fromBody: boolean } {
    const fromBody = (req.body as RefreshBody | undefined)?.refreshToken;
    return fromBody ? { token: fromBody, fromBody: true } : { token: this.cookie.read(req), fromBody: false };
  }

  /** A staff member working inside a client account must not change that person's password or sessions. */
  private static ownContext(req: Request): AuthContext {
    const context = AuthContext.of(req);
    if (context.actor) {
      throw new ForbiddenError("Not allowed while working inside a client account", {
        code: "NOT_ALLOWED_WHILE_SWITCHED",
      });
    }
    return context;
  }
}
