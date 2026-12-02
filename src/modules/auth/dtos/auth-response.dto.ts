import { z } from "zod";

import type { UserRecord } from "../../users/index.js";
import type { IssuedCode } from "../services/login-code.service.js";
import type { PendingLogin } from "../services/login-flow.service.js";
import type { SessionSummary } from "../services/session.service.js";
import type { AuthContext } from "../types/auth-context.js";
import type { Session } from "../types/auth.types.js";

// Response shapes of /api/v1/auth. The zod schemas document the API (/docs); the types the
// code builds are inferred from them, so docs and code cannot disagree.

export const authUserSchema = z.object({
  id: z.string().meta({ example: "65f0c2a1e4b0a1b2c3d4e5f6" }),
  ndid: z.string().nullable().meta({ description: "tenant (hotel group) id", example: "3f1c9b2e-…" }),
  email: z.string().meta({ example: "owner@hotel.com" }),
  name: z.string().nullable(),
  phone: z.string().nullable(),
  role: z.string().nullable().meta({ example: "superadmin" }),
  isAdmin: z.boolean().meta({ description: "account admin: manages the team, sees every property" }),
  scopes: z.array(z.string()).meta({ description: "account-level feature access", example: ["bookingEngine", "cms"] }),
  locations: z
    .array(z.object({ hid: z.string(), scopes: z.array(z.string()) }))
    .meta({ description: "properties a team member is assigned to, with their feature access" }),
  onboarding: z.boolean().meta({ description: "onboarding finished" }),
});

const tokenFields = {
  accessToken: z.string().meta({ description: "send as `Authorization: Bearer <accessToken>`" }),
  tokenType: z.literal("Bearer"),
  expiresAt: z.iso.datetime().meta({ description: "access token expiry; refresh shortly before" }),
};

export const sessionResponseSchema = z.object({
  ...tokenFields,
  isStaff: z.boolean().meta({
    description:
      "signed in with Google on a staff domain. Grants nothing today: staff open client accounts from the admin console",
  }),
  user: authUserSchema,
  refreshToken: z.string().optional().meta({
    description:
      "**mobile app only** (`X-Client-Platform: android|ios`). Browsers get it as an httpOnly cookie instead",
  }),
  refreshTokenExpiresAt: z.iso.datetime().optional().meta({ description: "mobile app only" }),
});

export const meResponseSchema = authUserSchema.extend({
  isStaff: z.boolean(),
  switchedBy: z
    .object({ email: z.string() })
    .nullable()
    .meta({ description: "set while a staff member works inside this account" }),
});

export const pendingLoginSchema = z.object({
  challengeId: z.string().meta({ description: "send it back with the code to POST /auth/otp/verify" }),
  purpose: z.enum(["login", "register", "password_reset"]),
  sentTo: z.string().meta({ description: "where the code went, partly hidden", example: "ow***@hotel.com" }),
  expiresAt: z.iso.datetime().meta({ description: "the code stops working after this" }),
  resendAfterSeconds: z.number().int().meta({ description: "wait this long before POST /auth/otp/resend" }),
  isNewAccount: z
    .boolean()
    .meta({ description: "the code will create the account (sign-up, or Google with a new email)" }),
});

export const resetCodeSchema = pendingLoginSchema.omit({ isNewAccount: true });

export const sessionSummarySchema = z.object({
  sessionId: z.string(),
  current: z.boolean().meta({ description: "the session making this request" }),
  platform: z.enum(["web", "android", "ios"]),
  deviceId: z.string().nullable(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  startedAt: z.iso.datetime(),
  lastActiveAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});
export const sessionListSchema = z.array(sessionSummarySchema);

export const jwksSchema = z.object({
  keys: z.array(
    z.object({ kty: z.string(), kid: z.string(), alg: z.string(), use: z.string(), n: z.string(), e: z.string() }),
  ),
});

export type AuthUserResponse = z.infer<typeof authUserSchema>;
export type SessionResponse = z.infer<typeof sessionResponseSchema>;
export type MeResponse = z.infer<typeof meResponseSchema>;
export type PendingLoginResponse = z.infer<typeof pendingLoginSchema>;
export type ResetCodeResponse = z.infer<typeof resetCodeSchema>;
export type SessionSummaryResponse = z.infer<typeof sessionSummarySchema>;

export class PendingLoginDto {
  static from(pending: PendingLogin): PendingLoginResponse {
    return { ...ResetCodeDto.from(pending), isNewAccount: pending.isNewAccount };
  }
}

export class ResetCodeDto {
  static from(issued: IssuedCode): ResetCodeResponse {
    return {
      challengeId: issued.challengeId,
      purpose: issued.purpose,
      sentTo: issued.sentTo,
      expiresAt: issued.expiresAt.toISOString(),
      resendAfterSeconds: issued.resendAfterSeconds,
    };
  }
}

export class SessionListDto {
  static from(sessions: SessionSummary[]): SessionSummaryResponse[] {
    return sessions.map((s) => ({
      sessionId: s.sessionId,
      current: s.current,
      platform: s.platform,
      deviceId: s.deviceId,
      ip: s.ip,
      userAgent: s.userAgent,
      startedAt: s.startedAt.toISOString(),
      lastActiveAt: s.lastActiveAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
    }));
  }
}

export class AuthUserDto {
  static from(user: UserRecord): AuthUserResponse {
    return {
      id: user.id,
      ndid: user.ndid,
      email: user.email,
      name: user.displayName ?? user.userName,
      phone: user.phone,
      role: user.role,
      isAdmin: user.isAdmin,
      scopes: user.scopes,
      locations: user.locations.map((l) => ({ hid: l.hid, scopes: l.scopes })),
      onboarding: user.onboarding,
    };
  }

  static me(user: UserRecord, context: AuthContext): MeResponse {
    return {
      ...AuthUserDto.from(user),
      isStaff: context.isStaff,
      switchedBy: context.actor ? { email: context.actor.email } : null,
    };
  }
}

export class SessionResponseDto {
  /**
   * Browsers get the refresh token only as an httpOnly cookie (page scripts cannot read it).
   * Native apps have no cookie jar for that, so they get it in the body (`includeRefreshToken`).
   */
  static from(
    session: Session,
    user: UserRecord,
    { includeRefreshToken = false, isStaff = false } = {},
  ): SessionResponse {
    return {
      accessToken: session.accessToken.token,
      tokenType: "Bearer",
      expiresAt: session.accessToken.expiresAt.toISOString(),
      isStaff,
      user: AuthUserDto.from(user),
      ...(includeRefreshToken
        ? {
            refreshToken: session.refreshToken.token,
            refreshTokenExpiresAt: session.refreshToken.expiresAt.toISOString(),
          }
        : {}),
    };
  }
}
