import type { UsersPort } from "../../users/index.js";
import { AccountInactiveError, InvalidTokenError } from "../errors/auth.errors.js";
import type { LegacyTokenService } from "../services/legacy-token.service.js";
import { AuthContext } from "../types/auth-context.js";
import type { TokenStrategy } from "./token.strategy.js";

/**
 * Old nexon tokens (HS256, `{ Email }`), verified locally with the shared secret, so the
 * current dashboard and Android app keep working without logging in again. The token only
 * holds an email, so the user is loaded on every request (what gian's authMiddleware does).
 *
 * Never staff: an old token cannot say how the person logged in, and nexon's login needs only a
 * password. Staff sign in again (Google or an emailed code) to open client accounts; the token
 * they get then names them (`act`), so the request is the account's but the actor is staff.
 */
export class LegacyTokenStrategy implements TokenStrategy {
  readonly algorithm = "HS256";

  constructor(
    private readonly legacyTokens: LegacyTokenService,
    private readonly users: Pick<UsersPort, "findByEmail">,
  ) {}

  async authenticate(token: string): Promise<AuthContext> {
    const { email, act } = await this.legacyTokens.verify(token);
    const user = await this.users.findByEmail(email);
    if (!user) throw new InvalidTokenError();
    if (!user.isActive) throw new AccountInactiveError();
    return AuthContext.fromUser(user, "legacy", null, { actor: act });
  }
}
