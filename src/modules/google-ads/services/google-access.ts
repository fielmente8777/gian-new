import type { AdsCallAuth, GoogleAdsApi } from "../../../integrations/google-ads/google-ads-api.client.js";
import { GoogleAdsApiError } from "../../../integrations/google-ads/google-ads-api.error.js";
import type { GoogleAdsOAuth } from "../../../integrations/google-ads/google-oauth.client.js";
import type { SecretBox } from "../../../shared/utils/secret-box.js";
import { GoogleAdsNotConfiguredError } from "../errors/google-ads.errors.js";
import type { ConnectionStore, StoredConnection } from "../types/google-ads.types.js";

/** What the services need from Google, once the server is set up for it. */
export interface GoogleKit {
  oauth: GoogleAdsOAuth;
  api: GoogleAdsApi;
  box: SecretBox;
}

/**
 * Opens a saved sign-in and calls Google with it. Every call goes through `use`, which:
 *  - fetches (or reuses) an access token from the sealed refresh token;
 *  - records Google's answer on the sign-in: a rejected sign-in is marked broken (the screens
 *    then say "connect again"), and a call that works clears an old error.
 * `kit` is null when GOOGLE_ADS_CLIENT_ID / _SECRET / _TOKEN_SECRET are not set; every use
 * then answers 503 GOOGLE_ADS_NOT_CONFIGURED instead of failing in a confusing way.
 */
export class GoogleAccess {
  constructor(
    private readonly kit: GoogleKit | null,
    private readonly connections: ConnectionStore,
    private readonly missing: string,
  ) {}

  get configured(): boolean {
    return this.kit !== null;
  }

  /** The kit, or 503 when the server isn't set up. */
  require(): GoogleKit {
    if (!this.kit) throw new GoogleAdsNotConfiguredError(this.missing);
    return this.kit;
  }

  seal(refreshToken: string): string {
    return this.require().box.seal(refreshToken);
  }

  /**
   * Runs `work` with this sign-in's access token. `loginCustomerId` is the manager account to go
   * through (the account itself for a direct one).
   */
  async use<T>(
    connection: StoredConnection,
    loginCustomerId: string | null,
    work: (api: GoogleAdsApi, auth: AdsCallAuth) => Promise<T>,
  ): Promise<T> {
    const kit = this.require();
    if (connection.status === "revoked" || !connection.refreshTokenSealed) {
      throw new GoogleAdsApiError(401, "SIGN_IN_EXPIRED", "This Google sign-in was disconnected.");
    }
    try {
      const accessToken = await kit.oauth.accessToken(kit.box.open(connection.refreshTokenSealed));
      const result = await work(kit.api, { accessToken, loginCustomerId });
      if (connection.lastError || connection.status === "broken") await this.connections.markOk(connection.id);
      return result;
    } catch (err) {
      // one cancelled or unreachable account says nothing about the sign-in; it is reported on
      // that account (sync run, link check), never saved as the sign-in's error
      if (err instanceof GoogleAdsApiError && err.affectsEveryAccount) await this.record(connection, err);
      throw err;
    }
  }

  /** Saves a problem on the sign-in, so the screens show it on the sign-in's card. */
  async record(connection: StoredConnection, err: GoogleAdsApiError): Promise<void> {
    await this.connections.markBroken(connection.id, err.problem, err.explanation).catch(() => undefined);
  }
}
