import type { AnalyticsProperty } from "../../../integrations/google-analytics/google-reports.client.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { AuthContext } from "../../auth/index.js";
import { GoogleSignInNeededError, UnknownAnalyticsPropertyError } from "../errors/google-analytics.errors.js";
import type {
  AnalyticsConnection,
  ConnectionStore,
  ConnectSessionStore,
  GoogleAccountStore,
} from "../types/google-analytics.types.js";
import type { GoogleAccess } from "./google-access.js";
import type { PropertyAccess } from "./property-access.js";

/** a sign-in must come back from Google within this time */
const STATE_TTL_MS = 15 * 60_000;
/** then the person has this long to pick the Analytics property */
const PICK_TTL_MS = 60 * 60_000;

export interface ConnectionView {
  connected: boolean;
  email: string | null;
  propertyId: string | null;
}

type FailReason = "cancelled" | "expired" | "failed";

/** What the sign-in window tells the dashboard page that opened it. */
export interface SignInResult {
  origin: string;
  message: { type: "GOOGLE_OAUTH_SUCCESS"; email: string } | { type: "GOOGLE_OAUTH_FAILED"; reason: FailReason };
}

/**
 * Connecting a property to Google Analytics: sign in with Google in a small window, then pick the
 * Analytics property.
 *
 * Only the person who just signed in with Google may list that Google account's properties and
 * pick one. Most hotels are connected through Eazotel's own Google login, so listing them for
 * anyone at a connected hotel (as nexon did) would show every client of Eazotel.
 */
export class ConnectService {
  constructor(
    private readonly google: GoogleAccess,
    private readonly access: PropertyAccess,
    private readonly connections: ConnectionStore,
    private readonly accounts: GoogleAccountStore,
    private readonly sessions: ConnectSessionStore,
    private readonly dashboard: { origin: string; allowed: readonly string[] },
    private readonly logger: Logger,
  ) {}

  async status(ctx: AuthContext, hid: string): Promise<ConnectionView> {
    return ConnectService.view(await this.connections.find(await this.access.read(ctx, hid)));
  }

  /** `origin`: the page that asked; the result is only ever sent to a dashboard we know. */
  async start(ctx: AuthContext, hid: string, origin: string | undefined): Promise<{ url: string }> {
    const key = await this.access.write(ctx, hid);
    const { oauth } = this.google.require();
    const back = origin && this.dashboard.allowed.includes(origin) ? origin : this.dashboard.origin;
    const state = await this.sessions.start({ ...key, userId: ctx.userId, origin: back }, STATE_TTL_MS);
    return { url: oauth.consentUrl(state) };
  }

  /** Google's redirect. A sign-in that went wrong is an answer too: the window passes it on. */
  async callback({ code, state, error }: { code?: string; state?: string; error?: string }): Promise<SignInResult> {
    const session = state ? await this.sessions.take(state) : null;
    if (!session) return ConnectService.failed(this.dashboard.origin, "expired");
    if (error || !code) return ConnectService.failed(session.origin, "cancelled");
    try {
      const signIn = await this.google.require().oauth.exchange(code);
      if (!signIn.email) return ConnectService.failed(session.origin, "failed");
      await this.accounts.save(signIn.email, signIn.refreshToken);
      await this.sessions.signedIn(session, signIn.email, PICK_TTL_MS);
      return { origin: session.origin, message: { type: "GOOGLE_OAUTH_SUCCESS", email: signIn.email } };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.logger.warn({ reason, hid: session.hid }, "google analytics: sign-in failed");
      return ConnectService.failed(session.origin, "failed");
    }
  }

  /** The Analytics properties of the Google account this person just signed in to. */
  async properties(ctx: AuthContext, hid: string): Promise<{ email: string; properties: AnalyticsProperty[] }> {
    const email = await this.sessions.signedInEmail(await this.access.write(ctx, hid), ctx.userId);
    if (!email) throw new GoogleSignInNeededError();
    return { email, properties: await this.google.use(email, (api, token) => api.properties(token)) };
  }

  async choose(ctx: AuthContext, hid: string, propertyId: string): Promise<ConnectionView> {
    const { email, properties } = await this.properties(ctx, hid);
    if (!properties.some((p) => p.propertyId === propertyId)) throw new UnknownAnalyticsPropertyError();
    await this.connections.save({ ndid: ctx.ndid, hid }, { email, propertyId });
    return ConnectService.view({ email, propertyId });
  }

  /** The hotel's link only; the Google sign-in stays (other hotels may use the same one). */
  async disconnect(ctx: AuthContext, hid: string): Promise<void> {
    await this.connections.remove(await this.access.write(ctx, hid));
  }

  private static view(connection: AnalyticsConnection | null): ConnectionView {
    return {
      connected: connection !== null,
      email: connection?.email ?? null,
      propertyId: connection?.propertyId ?? null,
    };
  }

  private static failed(origin: string, reason: FailReason): SignInResult {
    return { origin, message: { type: "GOOGLE_OAUTH_FAILED", reason } };
  }
}
