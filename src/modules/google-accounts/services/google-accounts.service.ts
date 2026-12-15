import type { GoogleAccountProbe } from "../../../integrations/google-accounts/google-account-probe.client.js";
import type { GoogleAdsOAuth } from "../../../integrations/google-ads/google-oauth.client.js";
import type { GianTokenCipher } from "../../../integrations/gian/gian-token-cipher.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { AuthContext } from "../../auth/index.js";
import {
  GmailNotConfiguredError,
  GmailOwnerOnlyError,
  GmailPropertyNotFoundError,
  GoogleDriveNotConfiguredError,
} from "../errors/google-accounts.errors.js";
import type { DriveStatus, GoogleAccountsStore } from "../types/google-accounts.types.js";

/** One product's Google sign-in: the OAuth client and how its token is sealed. null: not configured. */
export interface GoogleProductKit {
  oauth: GoogleAdsOAuth;
  cipher: GianTokenCipher;
}

export interface GoogleAccountsKits {
  gmail: GoogleProductKit | null;
  drive: GoogleProductKit | null;
  probe: GoogleAccountProbe;
}

/** the client's properties (hids), from the profiles module */
export type PropertiesOf = (ndid: string) => Promise<string[]>;

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
/** a sign-in must come back from Google within this time */
const STATE_TTL_MS = 15 * 60_000;

export type GmailOutcome = "connected" | "cancelled" | "error";

export interface DriveResult {
  ok: boolean;
  /** the dashboard page the window reports to */
  origin: string;
  message: string;
}

/**
 * Connecting a hotel's Gmail (lead emails) and a client's Google Drive (media imports) with Google,
 * run here instead of gian. The saved sign-ins stay in gian's documents and in gian's sealed format:
 * gian's Drive imports keep reading them, and connections made on gian keep working here.
 */
export class GoogleAccountsService {
  constructor(
    private readonly kits: GoogleAccountsKits,
    private readonly store: GoogleAccountsStore,
    private readonly properties: PropertiesOf,
    private readonly dashboard: { origin: string; allowed: readonly string[] },
    private readonly logger: Logger,
  ) {}

  // ── Gmail (per property; owners and admins, like every app on the Integrations page) ──

  async gmailStart(ctx: AuthContext, hid: string, origin: string | undefined): Promise<{ url: string }> {
    if (!ctx.isAdmin) throw new GmailOwnerOnlyError();
    const kit = this.kits.gmail;
    if (!kit) throw new GmailNotConfiguredError();
    const hids = await this.properties(ctx.ndid);
    if (!hids.includes(hid) || !ctx.canOpenProperty(hid)) throw new GmailPropertyNotFoundError();
    const state = await this.store.startConnect(
      { product: "gmail", ndid: ctx.ndid, hid, userId: ctx.userId, origin: this.back(origin) },
      STATE_TTL_MS,
    );
    return { url: kit.oauth.consentUrl(state) };
  }

  /** Google's redirect: where to send the browser (the property's Gmail page, with ?gmail=). */
  async gmailCallback({ code, state, error }: { code?: string; state?: string; error?: string }): Promise<string> {
    const session = state ? await this.store.takeConnect(state) : null;
    if (!session || session.product !== "gmail" || !session.hid) return `${this.dashboard.origin}/?gmail=error`;
    const page = (outcome: GmailOutcome) =>
      `${session.origin}/dashboard/client/${encodeURIComponent(session.hid as string)}/integration/gmail?gmail=${outcome}`;
    if (error || !code) return page("cancelled");
    const kit = this.kits.gmail;
    if (!kit) return page("error");
    try {
      const signIn = await kit.oauth.exchange(code);
      // the mailbox itself, which also proves Gmail access was granted
      const email = await this.kits.probe.gmailAddress(await kit.oauth.accessToken(signIn.refreshToken));
      await this.store.saveGmail(session.ndid, session.hid, email, kit.cipher.seal(signIn.refreshToken));
      this.logger.info({ ndid: session.ndid, hid: session.hid }, "gmail: connected");
      return page("connected");
    } catch (err) {
      this.logger.warn({ ndid: session.ndid, hid: session.hid, err: (err as Error).message }, "gmail: sign-in failed");
      return page("error");
    }
  }

  // ── Google Drive (per client; anyone in the account who imports media) ──

  async driveStatus(ctx: AuthContext): Promise<DriveStatus> {
    const record = await this.store.drive(ctx.ndid);
    const connected = record?.connected ?? false;
    return {
      configured: this.kits.drive !== null,
      publicAccess: true,
      connected,
      email: connected ? (record?.email ?? null) : null,
      connectedAt: connected ? (record?.connectedAt ?? null) : null,
      reconnectRequired: !connected && Boolean(record?.lastError),
    };
  }

  async driveStart(ctx: AuthContext, origin: string | undefined): Promise<{ authUrl: string }> {
    const kit = this.kits.drive;
    if (!kit) throw new GoogleDriveNotConfiguredError();
    const state = await this.store.startConnect(
      { product: "drive", ndid: ctx.ndid, hid: null, userId: ctx.userId, origin: this.back(origin) },
      STATE_TTL_MS,
    );
    return { authUrl: kit.oauth.consentUrl(state) };
  }

  async driveCallback({ code, state, error }: { code?: string; state?: string; error?: string }): Promise<DriveResult> {
    const session = state ? await this.store.takeConnect(state) : null;
    if (!session || session.product !== "drive") {
      return this.driveFailed(
        this.dashboard.origin,
        "This connection link was already used or has expired. Start again from the dashboard.",
      );
    }
    if (error || !code) {
      return this.driveFailed(
        session.origin,
        error === "access_denied" ? "Google Drive access was not granted." : "Google returned an authorization error.",
      );
    }
    const kit = this.kits.drive;
    if (!kit) return this.driveFailed(session.origin, "Google Drive is not set up on this server yet.");
    try {
      const signIn = await kit.oauth.exchange(code);
      let email: string | null;
      try {
        email = await this.kits.probe.driveEmail(await kit.oauth.accessToken(signIn.refreshToken));
      } catch {
        // not revoked: Google would drop the whole grant, also a Drive connection saved before
        return this.driveFailed(
          session.origin,
          "Read access to Google Drive was not granted. Connect again and allow access to your Drive files.",
        );
      }
      // the old token is not revoked: for the same Google account that would cancel the new one too
      await this.store.saveDrive(session.ndid, email ?? signIn.email, kit.cipher.seal(signIn.refreshToken), [
        DRIVE_SCOPE,
      ]);
      this.logger.info({ ndid: session.ndid }, "google drive: connected");
      return {
        ok: true,
        origin: session.origin,
        message: "Your Google Drive is connected. Return to the dashboard to extract images.",
      };
    } catch (err) {
      this.logger.warn({ ndid: session.ndid, err: (err as Error).message }, "google drive: sign-in failed");
      return this.driveFailed(session.origin, "Google Drive connection failed. Please try connecting again.");
    }
  }

  /** Forgets the Drive sign-in here and at Google. Works even when Google is down. */
  async driveDisconnect(ctx: AuthContext): Promise<void> {
    const sealed = await this.store.clearDrive(ctx.ndid);
    if (sealed && this.kits.drive) await this.revoke(this.kits.drive, sealed);
  }

  // ──

  /** the page that started the sign-in, when it is one of ours; else the live dashboard */
  private back(origin: string | undefined): string {
    return origin && this.dashboard.allowed.includes(origin) ? origin : this.dashboard.origin;
  }

  private async revoke(kit: GoogleProductKit, sealed: string): Promise<void> {
    try {
      await kit.oauth.revoke(kit.cipher.open(sealed));
    } catch {
      // a damaged value or another key: the record is gone either way
    }
  }

  private driveFailed(origin: string, message: string): DriveResult {
    return { ok: false, origin, message };
  }
}
