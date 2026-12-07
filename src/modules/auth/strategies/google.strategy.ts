import type { UserRecord, UsersPort } from "../../users/index.js";
import { GoogleLoginDisabledError, InvalidGoogleTokenError } from "../errors/auth.errors.js";
import { LegacyPasswordHash } from "../services/legacy-password-hash.js";
import type { StaffPolicy } from "../services/staff.policy.js";
import type { GoogleIdentity, GoogleIdentityVerifier } from "../types/auth.types.js";
import type { LoginResult, LoginStrategy } from "./login.strategy.js";

export interface GoogleLoginInput {
  idToken: string;
}

/** Who Google says this is, and the account with that email if there is one. Nothing is written. */
export interface GoogleIdentification {
  identity: GoogleIdentity;
  user: UserRecord | null;
  staff: boolean;
}

/**
 * "Sign in with Google" (dashboard button, Android/iOS sign-in). Like nexon: an unknown
 * email becomes a new account owner, starting with the default password "Eazotel@123", which
 * the hotel can change after logging in. Unlike nexon: the email must be verified by Google.
 * A verified email on a staff domain (eazotel.com, fielmente.com) makes the session staff.
 *
 * The new API uses `identify` (then the emailed code; the account is created only after it).
 * `authenticate` does everything at once, for the old nexon path /user/googleauth.
 */
export class GoogleStrategy implements LoginStrategy<GoogleLoginInput> {
  readonly method = "google";

  constructor(
    private readonly users: Pick<UsersPort, "findByEmail" | "createOwner" | "linkGoogleAccount">,
    private readonly verifier: GoogleIdentityVerifier | null,
    private readonly staffPolicy: StaffPolicy,
  ) {}

  async identify({ idToken }: GoogleLoginInput): Promise<GoogleIdentification> {
    if (!this.verifier) throw new GoogleLoginDisabledError();

    let identity: GoogleIdentity;
    try {
      identity = await this.verifier.verify(idToken);
    } catch (error) {
      throw new InvalidGoogleTokenError(GoogleStrategy.reason(error));
    }
    if (!identity.emailVerified) throw new InvalidGoogleTokenError("this Google email is not verified");
    return {
      identity,
      user: await this.users.findByEmail(identity.email),
      staff: this.staffPolicy.isStaffGoogleLogin(identity),
    };
  }

  async authenticate(input: GoogleLoginInput): Promise<LoginResult> {
    const { identity, user: existing, staff } = await this.identify(input);
    if (existing) {
      if (existing.googleId !== identity.sub) await this.users.linkGoogleAccount(existing.id, identity.sub);
      return { user: { ...existing, googleId: identity.sub }, created: false, staff };
    }

    const user = await this.users.createOwner({
      email: identity.email,
      name: GoogleStrategy.displayName(identity),
      googleId: identity.sub,
      legacyPasswordHash: LegacyPasswordHash.googleDefault,
    });
    return { user, created: true, staff };
  }

  /** Google's name, else the part of the email before "@". */
  static displayName(identity: GoogleIdentity): string {
    return identity.name?.trim() || identity.email.split("@")[0] || identity.email;
  }

  /** Google's library error, as a short reason the dashboard can show and support can act on. */
  static reason(error: unknown): string {
    const text = error instanceof Error ? error.message : String(error);
    if (/too late|expired/i.test(text)) return "the Google token has expired, try again";
    if (/too early/i.test(text)) return "the Google token is not valid yet: check this computer's clock";
    if (/recipient|audience/i.test(text)) return "the Google token was made for another app (client id not allowed on the server)";
    if (/certificate|fetch|network|ENOTFOUND|ECONN|timeout/i.test(text)) return "Google's keys could not be fetched, try again";
    return "the Google token could not be read";
  }
}
