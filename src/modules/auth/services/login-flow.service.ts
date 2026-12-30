import type { EventBus } from "../../../shared/events/event-bus.js";
import type { UserRecord, UsersPort } from "../../users/index.js";
import { AccountInactiveError, AccountNotReadyError, EmailTakenError, OtpExpiredError } from "../errors/auth.errors.js";
import "../events/auth.events.js";
import { GoogleStrategy, type GoogleLoginInput } from "../strategies/google.strategy.js";
import type { PasswordLoginInput, PasswordStrategy } from "../strategies/password.strategy.js";
import type { ChallengePurpose, ClientInfo, LoginChallenge, LoginMethod } from "../types/auth.types.js";
import type { CredentialService } from "./credential.service.js";
import { LegacyPasswordHash } from "./legacy-password-hash.js";
import type { IssuedCode, LoginCodeService } from "./login-code.service.js";
import type { StaffPolicy } from "./staff.policy.js";
import type { SessionService } from "./session.service.js";

/** Step 1 is done and a code was emailed. No session exists yet. */
export interface PendingLogin extends IssuedCode {
  /** true when the code will create the account (sign-up, or Google with an unknown email) */
  isNewAccount: boolean;
}

/** Step 2 is done: who signed in. The controller then starts the session. */
export interface CompletedLogin {
  user: UserRecord;
  staff: boolean;
  /** the code created the account */
  created: boolean;
  method: LoginMethod;
}

export interface SignupInput {
  email: string;
  password: string;
  name: string;
  phone?: string;
}

const LOGIN_STEPS: readonly ChallengePurpose[] = ["login", "register"];
const RESET_STEP: readonly ChallengePurpose[] = ["password_reset"];

/**
 * Every way into a hotel account takes two steps:
 *
 *   1. prove who you are: email + password, Google, or just the email ("send me a code");
 *   2. enter the 6-digit code emailed to the account's address.
 *
 * Only step 2 returns a session. Sign-up works the same way, and the account is created only
 * when the code is right. Forgotten passwords are reset with a code too.
 *
 * Asking for a code never tells whether an email has an account (unknown emails get a decoy).
 * Email + password and Google do tell, as they always have: a wrong password is refused at
 * step 1, and Google already proved the person owns the address.
 */
export class LoginFlowService {
  constructor(
    private readonly users: UsersPort,
    private readonly passwordLogin: PasswordStrategy,
    private readonly googleLogin: GoogleStrategy,
    private readonly credentials: CredentialService,
    private readonly codes: LoginCodeService,
    private readonly sessions: Pick<SessionService, "endAll">,
    private readonly events: EventBus,
    private readonly staffPolicy: Pick<StaffPolicy, "isStaffEmail">,
  ) {}

  // ── step 1 ──────────────────────────────────────────────────────────────

  async startWithPassword(input: PasswordLoginInput, client: ClientInfo): Promise<PendingLogin> {
    const { user } = await this.passwordLogin.authenticate(input);
    LoginFlowService.assertCanSignIn(user);
    return this.pending(
      await this.codes.issue({
        ...LoginFlowService.base(client),
        purpose: "login",
        method: "password",
        userId: user.id,
        email: user.email,
      }),
      false,
    );
  }

  /** "Email me a code": passwordless sign-in. Same answer whether or not the email has an account. */
  async startWithCode(email: string, client: ClientInfo): Promise<PendingLogin> {
    const user = await this.users.findByEmail(email);
    return this.pending(
      await this.codes.issue({
        ...LoginFlowService.base(client),
        purpose: "login",
        method: "otp",
        userId: user?.id ?? null,
        email: user?.email ?? email,
        decoy: !user,
      }),
      false,
    );
  }

  /** The address Google verified (the token is checked, nothing is written). */
  async googleEmail(input: GoogleLoginInput): Promise<string> {
    return (await this.googleLogin.identify(input)).identity.email;
  }

  async startWithGoogle(input: GoogleLoginInput, client: ClientInfo): Promise<PendingLogin> {
    const { identity, user, staff } = await this.googleLogin.identify(input);
    if (user) {
      LoginFlowService.assertCanSignIn(user);
      return this.pending(
        await this.codes.issue({
          ...LoginFlowService.base(client),
          purpose: "login",
          method: "google",
          userId: user.id,
          email: user.email,
          staff,
          googleSub: identity.sub,
        }),
        false,
      );
    }
    // a new owner, created after the code: no password until they set one through "Forgot password"
    return this.pending(
      await this.codes.issue({
        ...LoginFlowService.base(client),
        purpose: "register",
        method: "google",
        email: identity.email,
        staff,
        googleSub: identity.sub,
        signup: {
          name: GoogleStrategy.displayName(identity),
          phone: null,
          passwordHash: null,
          legacyHash: LegacyPasswordHash.unusable(),
          googleSub: identity.sub,
        },
      }),
      true,
    );
  }

  /** Self sign-up of a new account owner. Checked by email only, in any letter case. */
  async startSignup(input: SignupInput, client: ClientInfo): Promise<PendingLogin> {
    if (await this.users.findByEmail(input.email)) throw new EmailTakenError();
    const { passwordHash, legacyHash } = await this.credentials.hashesFor(input.password);
    return this.pending(
      await this.codes.issue({
        ...LoginFlowService.base(client),
        purpose: "register",
        method: "password",
        email: input.email,
        signup: { name: input.name, phone: input.phone ?? null, passwordHash, legacyHash, googleSub: null },
      }),
      true,
    );
  }

  async resendLoginCode(challengeId: string): Promise<PendingLogin> {
    const issued = await this.codes.resend(challengeId, LOGIN_STEPS);
    return this.pending(issued, issued.purpose === "register");
  }

  // ── step 2 ──────────────────────────────────────────────────────────────

  async complete(challengeId: string, code: string, client: ClientInfo): Promise<CompletedLogin> {
    const challenge = await this.codes.verify(challengeId, code, LOGIN_STEPS);
    const done = challenge.purpose === "register" ? await this.createAccount(challenge) : await this.signIn(challenge);
    if (done.user.ndid) {
      this.events.emit("user.logged_in", {
        userId: done.user.id,
        ndid: done.user.ndid,
        method: done.method,
        ip: client.ip,
        platform: client.platform,
      });
    }
    return done;
  }

  // ── forgotten password ──────────────────────────────────────────────────

  /** Same answer whether or not the email has an account. */
  async startPasswordReset(email: string, client: ClientInfo): Promise<IssuedCode> {
    const user = await this.users.findByEmail(email);
    return this.codes.issue({
      ...LoginFlowService.base(client),
      purpose: "password_reset",
      method: "otp",
      userId: user?.id ?? null,
      email: user?.email ?? email,
      decoy: !user,
    });
  }

  resendResetCode(challengeId: string): Promise<IssuedCode> {
    return this.codes.resend(challengeId, RESET_STEP);
  }

  /** Sets the new password and signs the user out of every device. */
  async completePasswordReset(
    challengeId: string,
    code: string,
    newPassword: string,
    client: ClientInfo,
  ): Promise<void> {
    const challenge = await this.codes.verify(challengeId, code, RESET_STEP);
    const user = challenge.userId ? await this.users.findById(challenge.userId) : null;
    if (!user) throw new OtpExpiredError();
    if (!user.isActive) throw new AccountInactiveError();

    await this.credentials.setPassword(user.id, newPassword);
    await this.sessions.endAll(user.id, "password_reset");
    this.events.emit("user.password_reset", { userId: user.id, ip: client.ip });
  }

  // ── helpers ─────────────────────────────────────────────────────────────

  private async signIn(challenge: LoginChallenge): Promise<CompletedLogin> {
    // the account may have been deleted or switched off while the code was on its way
    const user = challenge.userId ? await this.users.findById(challenge.userId) : null;
    if (!user) throw new OtpExpiredError();
    LoginFlowService.assertCanSignIn(user);

    let signedIn = user;
    if (challenge.method === "google" && challenge.googleSub && user.googleId !== challenge.googleSub) {
      await this.users.linkGoogleAccount(user.id, challenge.googleSub);
      signedIn = { ...user, googleId: challenge.googleSub };
    }
    return { user: signedIn, staff: this.isStaff(challenge, user), created: false, method: challenge.method };
  }

  private async createAccount(challenge: LoginChallenge): Promise<CompletedLogin> {
    const signup = challenge.signup;
    if (!signup) throw new OtpExpiredError();
    // someone may have signed up with this email while the code was on its way
    if (await this.users.findByEmail(challenge.email)) throw new EmailTakenError();

    const user = await this.users.createOwner({
      email: challenge.email,
      name: signup.name,
      ...(signup.phone ? { phone: signup.phone } : {}),
      ...(signup.googleSub ? { googleId: signup.googleSub } : {}),
      legacyPasswordHash: signup.legacyHash,
    });
    if (signup.passwordHash) await this.credentials.storeHashes(user.id, signup.passwordHash, signup.legacyHash);

    const method = challenge.method === "google" ? "google" : "password";
    if (user.ndid) this.events.emit("user.registered", { userId: user.id, ndid: user.ndid, email: user.email, method });
    return { user, staff: this.isStaff(challenge, user), created: true, method };
  }

  /** The right code proves the mailbox it was sent to, whatever step 1 was. */
  private isStaff(challenge: LoginChallenge, user: UserRecord): boolean {
    const sameMailbox = challenge.email.trim().toLowerCase() === user.email.trim().toLowerCase();
    return challenge.staff || (sameMailbox && this.staffPolicy.isStaffEmail(user.email));
  }

  private pending(issued: IssuedCode, isNewAccount: boolean): PendingLogin {
    return { ...issued, isNewAccount };
  }

  private static assertCanSignIn(user: UserRecord): void {
    if (!user.isActive) throw new AccountInactiveError();
    if (!user.ndid) throw new AccountNotReadyError();
  }

  /** The fields every request starts with. */
  private static base(client: ClientInfo) {
    return {
      userId: null,
      decoy: false,
      staff: false,
      googleSub: null,
      signup: null,
      ip: client.ip ?? null,
    };
  }
}
