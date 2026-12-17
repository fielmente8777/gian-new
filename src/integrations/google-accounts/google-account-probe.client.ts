import { GoogleApiError } from "../google-analytics/google-api.error.js";

const TIMEOUT_MS = 15_000;

/** Checks a fresh sign-in really reaches the product (the person may untick it on Google's page). */
export interface GoogleAccountProbe {
  /** the mailbox address; throws when Gmail access was not granted */
  gmailAddress(accessToken: string): Promise<string>;
  /** the Drive owner's email; throws when Drive access was not granted */
  driveEmail(accessToken: string): Promise<string | null>;
}

export class GoogleAccountProbeClient implements GoogleAccountProbe {
  async gmailAddress(accessToken: string): Promise<string> {
    const body = (await this.get("https://gmail.googleapis.com/gmail/v1/users/me/profile", accessToken)) as {
      emailAddress?: unknown;
    };
    if (typeof body.emailAddress !== "string" || !body.emailAddress) {
      throw new GoogleApiError("UNAVAILABLE", "Gmail did not say which mailbox this is");
    }
    return body.emailAddress.toLowerCase();
  }

  async driveEmail(accessToken: string): Promise<string | null> {
    const body = (await this.get(
      "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)",
      accessToken,
    )) as {
      user?: { emailAddress?: unknown };
    };
    const email = body.user?.emailAddress;
    return typeof email === "string" && email ? email.toLowerCase() : null;
  }

  private async get(url: string, accessToken: string): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw GoogleApiError.from(err);
    }
    const text = await res.text();
    if (!res.ok) throw GoogleApiError.fromAnswer(res.status, text);
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new GoogleApiError("UNAVAILABLE", "Google's answer was not readable");
    }
  }
}
