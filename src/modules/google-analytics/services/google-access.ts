import { GoogleApiError } from "../../../integrations/google-analytics/google-api.error.js";
import type { GoogleReports } from "../../../integrations/google-analytics/google-reports.client.js";
import type { GoogleAdsOAuth } from "../../../integrations/google-ads/google-oauth.client.js";
import { GoogleNotConfiguredError } from "../errors/google-analytics.errors.js";
import type { GoogleAccountStore } from "../types/google-analytics.types.js";

export interface GoogleKit {
  oauth: GoogleAdsOAuth;
  api: GoogleReports;
}

/** Opens a saved Google sign-in and calls Google with it. `kit` is null until the server is set up. */
export class GoogleAccess {
  constructor(
    private readonly kit: GoogleKit | null,
    private readonly accounts: GoogleAccountStore,
  ) {}

  require(): GoogleKit {
    if (!this.kit) throw new GoogleNotConfiguredError();
    return this.kit;
  }

  async use<T>(email: string, work: (api: GoogleReports, accessToken: string) => Promise<T>): Promise<T> {
    const { oauth, api } = this.require();
    const refreshToken = await this.accounts.refreshToken(email);
    if (!refreshToken) throw new GoogleApiError("SIGN_IN_EXPIRED", "no saved sign-in");
    try {
      return await work(api, await oauth.accessToken(refreshToken));
    } catch (err) {
      throw GoogleApiError.from(err);
    }
  }
}
