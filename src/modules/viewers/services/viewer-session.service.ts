import type { UsersPort } from "../../users/index.js";
import { VIEWER_TOKEN_AUDIENCE, VIEWER_TOKEN_TYPE } from "../constants/viewer-login.js";
import { ViewerLoginFailedError, ViewerNotVisibleError, ViewerSessionEndedError } from "../errors/viewers.errors.js";
import type {
  ActivityRecorder,
  HotelLookup,
  ViewerAccount,
  ViewerAccountStore,
  ViewerTokenSigner,
} from "../types/viewers.types.js";
import { ViewerAccountsService } from "./viewer-accounts.service.js";

export interface PasswordChecker {
  verify(plain: string, hash: string): Promise<boolean>;
  /** same time as a real check, for a login ID that does not exist */
  burn(plain: string): Promise<void>;
}

export interface ViewerSignIn {
  token: string;
  expiresAt: Date;
  viewer: { loginId: string; name: string; hotelName: string | null };
}

// a session is re-read from the database at most this often, so switching a login off or
// resetting its password ends open sessions within seconds
const SESSION_CACHE_MS = 15_000;
const SESSION_CACHE_MAX = 500;

/**
 * Signing in with a Login ID and password, and checking the resulting token on every gateway
 * request. The token is gian-new's own (RS256, typ "viewer", audience "eazotel-viewer"): nexon
 * and gian can't read it, and no other gian-new route accepts it.
 */
export class ViewerSessionService {
  private readonly cache = new Map<string, { at: number; account: ViewerAccount | null }>();

  constructor(
    private readonly store: ViewerAccountStore,
    private readonly users: Pick<UsersPort, "updateTeamMember">,
    private readonly hotels: HotelLookup,
    private readonly passwords: PasswordChecker,
    private readonly tokens: ViewerTokenSigner,
    private readonly activity: ActivityRecorder,
    private readonly sessionTtl: string,
    private readonly now: () => Date = () => new Date(),
    /**
     * Can nexon / gian see this login's account (ViewerGateway.isVisible)? Checked at every
     * sign-in: when they read another database than gian-new, the dashboard would open an empty
     * account and send the viewer to onboarding, so the sign-in is refused instead.
     */
    private readonly visible: (email: string) => Promise<boolean> = async () => true,
  ) {}

  async login(loginIdInput: string, password: string, ip?: string): Promise<ViewerSignIn> {
    const loginId = ViewerAccountsService.normalizeLoginId(loginIdInput);
    const account = loginId ? await this.store.findByLoginId(loginId) : null;
    if (!account) {
      await this.passwords.burn(password);
      throw new ViewerLoginFailedError();
    }
    if (!(await this.passwords.verify(password, account.passwordHash))) throw new ViewerLoginFailedError();
    if (!account.enabled) throw new ViewerSessionEndedError();

    // properties added since the login was made become visible too (when it may see all)
    const hotel = await this.hotels(account.ndid);
    if (hotel) {
      const row = await this.users.updateTeamMember(account.userId, account.ndid, {
        locations: ViewerAccountsService.locations(hotel.properties, account.access),
      });
      // its Zucks_users row was deleted (e.g. from the old team page): nothing could be read
      if (!row) throw new ViewerSessionEndedError();
    }
    if (!(await this.visible(account.email))) throw new ViewerNotVisibleError();
    await this.store.update(account.id, account.ndid, { lastLoginAt: this.now() });

    const issued = await this.tokens.signScoped(
      VIEWER_TOKEN_TYPE,
      account.id,
      { ndid: account.ndid, ver: account.tokenVersion },
      { audience: VIEWER_TOKEN_AUDIENCE, ttl: this.sessionTtl },
    );
    await this.activity([
      {
        ndid: account.ndid,
        hid: null,
        actor: { kind: "member", id: account.userId, email: account.loginId, name: account.name },
        source: "dashboard",
        action: "member.signed_in",
        summary: `View-only login ${account.loginId} signed in`,
        details: { viewer: account.loginId },
        ip: ip ?? null,
      },
    ]);
    return { ...issued, viewer: { loginId: account.loginId, name: account.name, hotelName: hotel?.hotelName ?? null } };
  }

  /** The login behind a token, still on and not reset since. Throws ViewerSessionEndedError otherwise. */
  async authenticate(token: string): Promise<ViewerAccount> {
    let claims: Record<string, unknown> & { sub: string };
    try {
      claims = await this.tokens.verifyScoped(token, VIEWER_TOKEN_TYPE, VIEWER_TOKEN_AUDIENCE);
    } catch {
      throw new ViewerSessionEndedError();
    }
    const account = await this.load(claims.sub);
    if (!account || !account.enabled || account.ndid !== claims.ndid || account.tokenVersion !== claims.ver) {
      throw new ViewerSessionEndedError();
    }
    return account;
  }

  /** Drops a cached session (after a reset, switch-off or removal in this process). */
  forget(accountId: string): void {
    this.cache.delete(accountId);
  }

  private async load(id: string): Promise<ViewerAccount | null> {
    const hit = this.cache.get(id);
    if (hit && hit.at > Date.now() - SESSION_CACHE_MS) return hit.account;
    const account = await this.store.findById(id);
    if (this.cache.size >= SESSION_CACHE_MAX) this.cache.delete(this.cache.keys().next().value as string);
    this.cache.set(id, { at: Date.now(), account });
    return account;
  }
}
