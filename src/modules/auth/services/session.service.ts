import { randomUUID } from "node:crypto";

import type { UserRecord, UsersPort } from "../../users/index.js";
import { MAX_LISTED_SESSIONS } from "../constants/auth.constants.js";
import { AccountInactiveError, InvalidRefreshTokenError, SessionNotFoundError } from "../errors/auth.errors.js";
import { AuthContext } from "../types/auth-context.js";
import type { ActiveSession, ClientInfo, RevokeReason, Session } from "../types/auth.types.js";

export interface SessionSummary extends ActiveSession {
  /** the session of the request that asked */
  current: boolean;
}
import type { RefreshTokenService } from "./refresh-token.service.js";
import type { StaffPolicy } from "./staff.policy.js";
import type { TokenService } from "./token.service.js";

/**
 * A session = one login on one device (browser or phone): a refresh-token family plus
 * short access tokens. Access-token claims are rebuilt from the user on every refresh, so
 * permission changes and deactivation take effect within one access-token lifetime.
 */
export class SessionService {
  constructor(
    private readonly tokens: TokenService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly users: Pick<UsersPort, "findById">,
    private readonly staffPolicy: StaffPolicy,
  ) {}

  async start(user: UserRecord, client: ClientInfo, { staff = false } = {}): Promise<Session> {
    const sessionId = randomUUID();
    const context = AuthContext.fromUser(user, "access", sessionId, { staff });
    const refreshToken = await this.refreshTokens.issue(user.id, sessionId, client, context.isStaff);
    const accessToken = await this.tokens.signAccessToken(context.toClaims(sessionId));
    return { sessionId, accessToken, refreshToken };
  }

  async refresh(token: string, client: ClientInfo): Promise<{ session: Session; user: UserRecord; staff: boolean }> {
    const rotated = await this.refreshTokens.rotate(token, client);
    const user = await this.users.findById(rotated.userId);
    if (!user || !user.isActive) {
      await this.refreshTokens.revokeFamily(rotated.familyId, "inactive");
      throw user ? new AccountInactiveError() : new InvalidRefreshTokenError();
    }
    // removing a domain from AUTH_STAFF_EMAIL_DOMAINS ends staff rights at the next refresh
    const staff = rotated.staff && this.staffPolicy.isStaffEmail(user.email);
    const context = AuthContext.fromUser(user, "access", rotated.familyId, { staff });
    const accessToken = await this.tokens.signAccessToken(context.toClaims(rotated.familyId));
    return {
      session: { sessionId: rotated.familyId, accessToken, refreshToken: rotated.refreshToken },
      user,
      staff: context.isStaff,
    };
  }

  async end(token: string): Promise<void> {
    await this.refreshTokens.revoke(token, "logout");
  }

  /** Logs the user out everywhere except the given session (after a password change). */
  async endOthers(userId: string, keepSessionId: string | null): Promise<void> {
    await this.refreshTokens.revokeAllForUser(userId, "password_changed", keepSessionId ?? undefined);
  }

  /** Logs the user out of every device, this one included. */
  async endAll(userId: string, reason: Extract<RevokeReason, "logout_all" | "password_reset" | "team_change">): Promise<void> {
    await this.refreshTokens.revokeAllForUser(userId, reason);
  }

  /** The devices the user is signed in on; `current` marks the one asking. */
  async list(userId: string, currentSessionId: string | null): Promise<SessionSummary[]> {
    const sessions = await this.refreshTokens.listActive(userId, MAX_LISTED_SESSIONS);
    return sessions.map((s) => ({ ...s, current: s.sessionId === currentSessionId }));
  }

  /**
   * Signs one device out. Its refresh token stops working at once; an access token it already
   * holds keeps working until it expires (AUTH_ACCESS_TTL, 15 minutes by default).
   */
  async endOne(userId: string, sessionId: string): Promise<void> {
    if (!(await this.refreshTokens.revokeSessionOfUser(userId, sessionId, "session_ended"))) {
      throw new SessionNotFoundError();
    }
  }
}
