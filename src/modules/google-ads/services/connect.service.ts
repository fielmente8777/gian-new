import { GoogleAdsApiError } from "../../../integrations/google-ads/google-ads-api.error.js";
import type { Logger } from "../../../shared/logger/logger.js";
import { GoogleAdsConnectionNotFoundError } from "../errors/google-ads.errors.js";
import type { LegacyStore } from "../repositories/legacy.repository.js";
import type {
  Actor,
  ConnectionKind,
  ConnectionRecord,
  ConnectionStore,
  DirectoryStore,
  OAuthStateStore,
  StoredConnection,
} from "../types/google-ads.types.js";
import type { DiscoveryResult, DiscoveryService } from "./discovery.service.js";
import type { GoogleAccess } from "./google-access.js";
import type { LinkService } from "./link.service.js";

/** a sign-in must come back from Google within this time */
const STATE_TTL_MS = 15 * 60_000;

/** Where the browser goes after Google: the hotel dashboard or the admin console. */
export interface ReturnUrls {
  hotel: string;
  admin: string;
}

/**
 * Connecting Google sign-ins.
 *
 * Both screens use the same callback (GET /api/v1/google-ads/oauth/callback). What happens there
 * is decided by the state saved when the sign-in started, never by the browser:
 *   - agency (admin console, google_ads.manage): Eazotel's Google login; its accounts are listed
 *     and staff link each one to a client;
 *   - hotel (dashboard, owner or admin of the hotel): the hotel's own Google login. Its accounts
 *     are listed for the hotel to pick from. Eazotel's agency login is refused here, so a staff
 *     member using a client's dashboard can never attach every client's account to it.
 */
export class ConnectService {
  constructor(
    private readonly google: GoogleAccess,
    private readonly connections: ConnectionStore,
    private readonly directory: DirectoryStore,
    private readonly states: OAuthStateStore,
    private readonly discovery: DiscoveryService,
    private readonly links: LinkService,
    private readonly legacy: LegacyStore,
    private readonly urls: ReturnUrls,
    private readonly logger: Logger,
  ) {}

  /** Google's consent page for a new sign-in. */
  async start(
    kind: ConnectionKind,
    owner: { ndid: string; hid: string } | null,
    actor: Actor,
  ): Promise<{ url: string }> {
    const { oauth } = this.google.require();
    const token = await this.states.create(
      {
        kind,
        ndid: owner?.ndid ?? null,
        hid: owner?.hid ?? null,
        actor,
        returnTo: kind === "agency" ? this.urls.admin : this.urls.hotel,
      },
      STATE_TTL_MS,
    );
    return { url: oauth.consentUrl(token) };
  }

  /**
   * Google's redirect. Always answers with where to send the browser, with the outcome in the
   * query string (googleAds=connected|cancelled|expired|failed|agency_login), never an error page.
   */
  async callback(input: { code?: string; state?: string; error?: string }): Promise<string> {
    const state = input.state ? await this.states.take(input.state) : null;
    if (!state) return ConnectService.withQuery(this.urls.hotel, { googleAds: "expired" });
    const back = (params: Record<string, string>) => ConnectService.withQuery(state.returnTo, params);
    if (input.error || !input.code) return back({ googleAds: "cancelled" });

    try {
      const { oauth } = this.google.require();
      const signIn = await oauth.exchange(input.code);
      if (state.kind === "hotel" && (await this.connections.agencyByGoogleAccount(signIn.googleAccountId))) {
        // not revoked: revoking would end Eazotel's own sign-in too (same Google user, same app)
        return back({ googleAds: "agency_login" });
      }
      const connection = await this.connections.upsert({
        kind: state.kind,
        ndid: state.kind === "hotel" ? state.ndid : null,
        hid: state.kind === "hotel" ? state.hid : null,
        googleAccountId: signIn.googleAccountId,
        googleEmail: signIn.email,
        refreshTokenSealed: this.google.seal(signIn.refreshToken),
        createdBy: state.actor,
      });
      try {
        await this.discovery.discover(connection);
        return back({ googleAds: "connected", connection: connection.id });
      } catch (err) {
        // the sign-in is saved; the list screen shows why Google gave no accounts
        const problem = err instanceof GoogleAdsApiError ? err.problem : "UNKNOWN";
        return back({ googleAds: "connected", connection: connection.id, problem });
      }
    } catch (err) {
      this.logger.warn({ err: GoogleAdsApiError.words(err), kind: state.kind }, "google ads: sign-in failed");
      const problem = err instanceof GoogleAdsApiError ? err.problem : "UNKNOWN";
      return back({ googleAds: "failed", problem });
    }
  }

  /** "Check accounts" again for a sign-in. */
  async refresh(connectionId: string, owner?: string): Promise<DiscoveryResult> {
    const connection = await this.find(connectionId, owner);
    return this.discovery.discover(connection);
  }

  /** The sign-ins of a hotel, or of everyone (staff). Tokens never leave. */
  async list(filter: { ndid?: string; kind?: ConnectionKind } = {}): Promise<ConnectionRecord[]> {
    const rows = await this.connections.list({ ...filter, status: ["active", "broken"] });
    return rows.map(ConnectService.public);
  }

  /**
   * Disconnects a sign-in. The accounts linked through it are moved to another sign-in that
   * reaches them, or unlinked (hotel sign-ins: their data leaves the hotel's dashboard).
   * Google is told to forget the sign-in unless another of our sign-ins uses the same Google login.
   */
  async disconnect(connectionId: string, actor: Actor, owner?: string): Promise<{ unlinked: number; moved: number }> {
    const connection = await this.find(connectionId, owner);
    const outcome = await this.links.afterDisconnect(connection, actor);
    await this.connections.revoke(connection.id);
    await this.directory.removeConnection(connection.id);
    const sameLogin = (await this.connections.list({ status: ["active", "broken"] })).some(
      (c) => c.googleAccountId === connection.googleAccountId && c.id !== connection.id,
    );
    if (!sameLogin && connection.refreshTokenSealed && this.google.configured) {
      try {
        const { oauth, box } = this.google.require();
        await oauth.revoke(box.open(connection.refreshTokenSealed));
      } catch {
        // disconnecting never fails because Google is down
      }
    }
    return outcome;
  }

  /**
   * Imports a Google login gian's old connect flow saved (googleadslogins) as Eazotel's agency
   * sign-in, so nobody has to sign in again. gian's copies of that login in hotels are switched
   * off, so gian's old sync stops spreading every client's account into those hotels.
   */
  async importLegacyAgency(
    googleAccountId: string,
    actor: Actor,
  ): Promise<{
    connection: ConnectionRecord;
    discovery: DiscoveryResult | null;
    problem: string | null;
    turnedOff: number;
  }> {
    const { oauth } = this.google.require();
    const token = await this.legacy.loginToken(googleAccountId);
    if (!token) throw new GoogleAdsConnectionNotFoundError();
    await oauth.accessToken(token); // proves the token still works before anything is saved
    const login = (await this.legacy.logins()).find((l) => l.googleAccountId === googleAccountId);
    const connection = await this.connections.upsert({
      kind: "agency",
      ndid: null,
      hid: null,
      googleAccountId,
      googleEmail: login?.googleEmail ?? null,
      refreshTokenSealed: this.google.seal(token),
      createdBy: actor,
    });
    let turnedOff = 0;
    for (const hotel of login?.hotels ?? []) turnedOff += await this.legacy.turnOffLogin(googleAccountId, hotel.ndid);
    try {
      return {
        connection: ConnectService.public(connection),
        discovery: await this.discovery.discover(connection),
        problem: null,
        turnedOff,
      };
    } catch (err) {
      return {
        connection: ConnectService.public(connection),
        discovery: null,
        problem: GoogleAdsApiError.words(err),
        turnedOff,
      };
    }
  }

  private async find(connectionId: string, owner?: string): Promise<StoredConnection> {
    const connection = await this.connections.findById(connectionId);
    // another hotel's sign-in looks the same as one that doesn't exist
    if (
      !connection ||
      connection.status === "revoked" ||
      (owner !== undefined && (connection.kind !== "hotel" || connection.ndid !== owner))
    ) {
      throw new GoogleAdsConnectionNotFoundError();
    }
    return connection;
  }

  static public(c: StoredConnection | ConnectionRecord): ConnectionRecord {
    const { refreshTokenSealed: _token, ...rest } = c as StoredConnection;
    return rest;
  }

  static withQuery(url: string, params: Record<string, string>): string {
    const u = new URL(url);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    return u.toString();
  }
}
