import type { ClientPlatform } from "../../../shared/http/request-client.js";
import type { AuthContext } from "./auth-context.js";

/** How step 1 of a login was done. Every method then needs the emailed code (step 2). */
export type LoginMethod = "password" | "google" | "otp";

/** Where the request's identity came from: our RS256 access token, or an old nexon HS256 token. */
export type TokenSource = "access" | "legacy";

/** Permissions of the user on one property (from Zucks_users.assigned_location). */
export interface PropertyAccess {
  hid: string;
  perms: string[];
}

/** The staff member acting inside a client account (JWT `act` claim, RFC 8693). */
export interface Actor {
  sub: string;
  email: string;
}

/** Claims of an access token (besides iss, aud, iat, exp, jti). */
export interface AccessClaims {
  /** user id (Zucks_users _id) */
  sub: string;
  /** session id = refresh-token family; lets "log out other devices" keep this one */
  sid: string;
  ndid: string;
  email: string;
  role: string | null;
  admin: boolean;
  /** account-level permissions (accessScope flags that are true) */
  perms: string[];
  props: PropertyAccess[];
  /** Eazotel / Fielmente team member (verified Google login on a staff domain) */
  staff: boolean;
  /** present when a staff member switched into this account; the token then has no refresh token */
  act?: Actor;
}

export interface IssuedToken {
  token: string;
  expiresAt: Date;
}

export interface Session {
  sessionId: string;
  accessToken: IssuedToken;
  refreshToken: IssuedToken;
}

/** Who is calling, stored with refresh tokens so a user can see and end their sessions later. */
export interface ClientInfo {
  platform?: ClientPlatform;
  deviceId?: string;
  ip?: string;
  userAgent?: string;
}

// ── ports: implemented by the mongoose repositories, faked in tests ──────────

export interface StoredCredential {
  userId: string;
  passwordHash: string;
  /** nexon's accesskey at the time passwordHash was written (see CredentialService) */
  legacyHash: string | null;
}

export interface CredentialStore {
  findByUserId(userId: string): Promise<StoredCredential | null>;
  upsert(credential: StoredCredential): Promise<void>;
}

export type RevokeReason =
  "rotated" | "logout" | "logout_all" | "session_ended" | "reuse" | "password_changed" | "password_reset" | "inactive"
  /** the owner changed this person's password or removed them from the team */
  | "team_change";

export interface StoredRefreshToken {
  tokenHash: string;
  familyId: string;
  userId: string;
  audience: string;
  /** the login that started this family was a staff login; carried over on every rotation */
  staff: boolean;
  expiresAt: Date;
  revokedAt: Date | null;
  revokedReason: RevokeReason | null;
  replacedByHash: string | null;
}

export interface NewRefreshToken extends ClientInfo {
  tokenHash: string;
  familyId: string;
  userId: string;
  audience: string;
  staff: boolean;
  expiresAt: Date;
}

/** One signed-in device: a refresh-token family that is still usable. */
export interface ActiveSession {
  sessionId: string;
  platform: ClientPlatform;
  deviceId: string | null;
  ip: string | null;
  userAgent: string | null;
  /** when the login happened */
  startedAt: Date;
  /** the last refresh (or the login, if it never refreshed) */
  lastActiveAt: Date;
  expiresAt: Date;
}

export interface RefreshTokenStore {
  create(token: NewRefreshToken): Promise<void>;
  findByHash(tokenHash: string): Promise<StoredRefreshToken | null>;
  /** Atomically marks an active token as rotated. False when it was no longer active (lost a race). */
  markRotated(tokenHash: string, replacedByHash: string): Promise<boolean>;
  revokeFamily(familyId: string, reason: RevokeReason): Promise<void>;
  revokeAllForUser(userId: string, reason: RevokeReason, exceptFamilyId?: string): Promise<void>;
  /** The user's usable sessions for this audience, most recently active first, at most `limit`. */
  listActive(userId: string, audience: string, now: Date, limit: number): Promise<ActiveSession[]>;
  /** Ends one session, only if it belongs to this user. False when there was no such active session. */
  revokeFamilyOfUser(familyId: string, userId: string, reason: RevokeReason): Promise<boolean>;
}

// ── emailed login codes ─────────────────────────────────────────────────────

/** What a code unlocks. A code for one purpose never works for another. */
export type ChallengePurpose = "login" | "register" | "password_reset";

/**
 * A new account waiting for its email code. Nothing is written to Zucks_users until the code
 * is right, so a typo in an email never leaves a half-made account. The password is kept
 * only as hashes, never as text.
 */
export interface PendingSignup {
  name: string;
  phone: string | null;
  /** bcrypt; null for a Google sign-up (it starts with the default password) */
  passwordHash: string | null;
  /** nexon's SHA-256 for Zucks_users.accesskey */
  legacyHash: string;
  googleSub: string | null;
}

export interface NewLoginChallenge {
  id: string;
  purpose: ChallengePurpose;
  method: LoginMethod;
  /**
   * The account the code is for. Null for a sign-up (no account yet), and for a decoy: a
   * code asked for an unknown email, which is stored and answered like a real one but never
   * sent and never accepted, so the answer does not reveal which emails have accounts.
   */
  userId: string | null;
  /** lower-cased address the code goes to (or would go to, for a decoy) */
  email: string;
  decoy: boolean;
  /** Google sign-in on a staff domain (see StaffPolicy) */
  staff: boolean;
  googleSub: string | null;
  signup: PendingSignup | null;
  codeHash: string;
  lastSentAt: Date;
  expiresAt: Date;
  ip: string | null;
}

export interface LoginChallenge extends NewLoginChallenge {
  attempts: number;
  sends: number;
  consumedAt: Date | null;
}

export interface LoginCodeReplacement {
  codeHash: string;
  lastSentAt: Date;
  expiresAt: Date;
}

export interface LoginChallengeStore {
  create(challenge: NewLoginChallenge): Promise<void>;
  find(id: string): Promise<LoginChallenge | null>;
  /** Atomically counts one attempt. False when the challenge is used or `maxAttempts` were already made. */
  recordAttempt(id: string, maxAttempts: number): Promise<boolean>;
  /** Atomically marks the challenge used. False when it was already used, so a code works once. */
  consume(id: string, at: Date): Promise<boolean>;
  /**
   * Atomically swaps in a new code, unless the challenge is used or expired, the last code
   * was sent after `sentBefore`, or `maxSends` codes were sent already.
   */
  replaceCode(id: string, code: LoginCodeReplacement, sentBefore: Date, maxSends: number, now: Date): Promise<boolean>;
  delete(id: string): Promise<void>;
  /** Codes sent to this address since `since`, over all its challenges (resends included). */
  sendsSince(email: string, since: Date): Promise<number>;
}

/** A verified Google identity (structurally matches integrations/google). */
export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  /** Google Workspace domain of the account (`hd` claim), when it has one */
  hostedDomain: string | null;
}

export interface GoogleIdentityVerifier {
  verify(idToken: string): Promise<GoogleIdentity>;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by AuthenticateMiddleware. Read it with AuthContext.of(req). */
      auth?: AuthContext;
    }
  }
}
