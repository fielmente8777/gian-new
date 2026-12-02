import { generateKeyPairSync, randomUUID } from "node:crypto";

import { appConfig } from "../../../config/app.config.js";
import { Env } from "../../../config/env.js";
import { FULL_ACCESS_SCOPE } from "../../users/index.js";
import type {
  CreateOwnerInput,
  CreateTeamMemberInput,
  CreateViewerInput,
  TeamLocationInput,
  TeamMemberUpdate,
  UserRecord,
  UsersPort,
} from "../../users/index.js";
import { authConfig, type AuthConfig } from "../config/auth.config.js";
import type { Mailer, MailMessage } from "../../../integrations/mail/mailer.js";
import type {
  ActiveSession,
  CredentialStore,
  GoogleIdentity,
  GoogleIdentityVerifier,
  LoginChallenge,
  LoginChallengeStore,
  LoginCodeReplacement,
  NewLoginChallenge,
  NewRefreshToken,
  RefreshTokenStore,
  RevokeReason,
  StoredCredential,
  StoredRefreshToken,
} from "../types/auth.types.js";

// In-memory stand-ins for MongoDB and Google, so auth tests need no database or network.

export const LEGACY_SECRET = "test-legacy-secret-that-is-at-least-32-chars";

const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
  type: "pkcs8",
  format: "pem",
});

/** Real config, parsed by the real schemas, with test values. */
export function testConfig(overrides: Record<string, string> = {}) {
  return Env.validate(
    { app: appConfig, auth: authConfig },
    {
      NODE_ENV: "test",
      CORS_ORIGINS: "http://dashboard.test",
      RATE_LIMIT_MAX: "0",
      AUTH_JWT_PRIVATE_KEY: Buffer.from(String(privateKey)).toString("base64"),
      AUTH_JWT_KEY_ID: "test-1",
      AUTH_COOKIE_SECURE: "false",
      AUTH_BCRYPT_ROUNDS: "10",
      AUTH_LEGACY_JWT_SECRET: LEGACY_SECRET,
      ...overrides,
    },
  );
}

export function testAuthConfig(overrides: Record<string, string> = {}): AuthConfig {
  return testConfig(overrides).auth;
}

export class InMemoryUsers implements UsersPort {
  readonly records = new Map<string, UserRecord>();
  readonly legacyHashes = new Map<string, string>();

  add(partial: Partial<UserRecord> & { email: string }, legacyHash?: string): UserRecord {
    const user: UserRecord = {
      id: randomUUID().replace(/-/g, "").slice(0, 24),
      ndid: randomUUID(),
      displayName: "Test User",
      userName: "Test User",
      phone: null,
      role: "superadmin",
      isAdmin: true,
      isActive: true,
      googleId: null,
      scopes: ["bookingEngine", "cms"],
      locations: [],
      onboarding: true,
      createdAt: null,
      ...partial,
    };
    this.records.set(user.id, user);
    if (legacyHash) this.legacyHashes.set(user.id, legacyHash);
    return user;
  }

  async findById(id: string) {
    return this.records.get(id) ?? null;
  }

  async findByEmail(email: string) {
    const all = [...this.records.values()];
    return (
      all.find((u) => u.email === email.trim()) ??
      all.find((u) => u.email.toLowerCase() === email.trim().toLowerCase()) ??
      null
    );
  }

  async ndidsByEmail(text: string, limit: number) {
    const needle = text.toLowerCase();
    return [
      ...new Set(
        [...this.records.values()].filter((u) => u.ndid && u.email.toLowerCase().includes(needle)).map((u) => u.ndid!),
      ),
    ].slice(0, limit);
  }

  /** the owner = the first admin added for the tenant */
  async ownerNdidsWithEmailDomains(domains: string[]) {
    const ends = domains.map((d) => `@${d.toLowerCase()}`);
    const owners = new Map<string, string>();
    for (const u of this.records.values())
      if (u.ndid && u.isAdmin && !owners.has(u.ndid)) owners.set(u.ndid, u.email.toLowerCase());
    return [...owners].filter(([, email]) => ends.some((e) => email.endsWith(e))).map(([ndid]) => ndid);
  }


  async findOwnerByNdid(ndid: string) {
    return [...this.records.values()].find((u) => u.ndid === ndid && u.isAdmin) ?? null;
  }

  async listByNdid(ndid: string) {
    return [...this.records.values()].filter((u) => u.ndid === ndid);
  }

  async setPhone(id: string, phone: string | null, options: { onlyIfEmpty?: boolean } = {}) {
    const user = this.records.get(id);
    if (!user || (options.onlyIfEmpty && user.phone)) return false;
    const value = phone?.trim() || null;
    if (user.phone === value) return false;
    user.phone = value;
    return true;
  }

  async ownersWithoutPhone(limit: number) {
    const owners = new Map<string, UserRecord>();
    for (const u of this.records.values()) if (u.ndid && u.isAdmin && !owners.has(u.ndid)) owners.set(u.ndid, u);
    return [...owners.values()].filter((u) => !u.phone).slice(0, limit);
  }

  async createOwner(input: CreateOwnerInput) {
    return this.add(
      {
        email: input.email,
        displayName: input.name,
        userName: input.name,
        phone: input.phone ?? null,
        googleId: input.googleId ?? null,
        scopes: Object.keys(FULL_ACCESS_SCOPE).sort(),
        onboarding: false,
      },
      input.legacyPasswordHash,
    );
  }

  async linkGoogleAccount(id: string, googleId: string) {
    const user = this.records.get(id);
    if (user) this.records.set(id, { ...user, googleId });
  }

  async getLegacyPasswordHash(id: string) {
    return this.legacyHashes.get(id) ?? null;
  }

  async setLegacyPasswordHash(id: string, hash: string) {
    this.legacyHashes.set(id, hash);
  }

  async emailsInUse(emails: string[]) {
    const all = new Set([...this.records.values()].map((u) => u.email.toLowerCase()));
    return [...new Set(emails.map((e) => e.trim().toLowerCase()))].filter((e) => all.has(e));
  }

  /** the stored locations as the mapper reads them: only the flags that are on */
  private static locations(locations: TeamLocationInput[]) {
    return locations.map((l) => ({
      hid: l.hid,
      scopes: Object.entries(l.accessScope)
        .filter(([, on]) => on)
        .map(([key]) => key)
        .sort(),
    }));
  }

  async createViewer(input: CreateViewerInput) {
    return this.add(
      {
        email: input.email,
        ndid: input.ndid,
        displayName: input.name,
        userName: input.name,
        phone: null,
        role: "viewer",
        isAdmin: false,
        scopes: [],
        locations: InMemoryUsers.locations(input.locations),
        onboarding: false,
      },
      "!viewer:test",
    );
  }

  async createTeamMember(input: CreateTeamMemberInput) {
    return this.add(
      {
        email: input.email,
        ndid: input.ndid,
        displayName: input.name,
        userName: input.name,
        phone: input.phone,
        role: "admin",
        isAdmin: false,
        scopes: [],
        locations: InMemoryUsers.locations(input.locations),
        onboarding: false,
      },
      input.legacyPasswordHash,
    );
  }

  async updateTeamMember(id: string, ndid: string, changes: TeamMemberUpdate) {
    const user = this.records.get(id);
    if (!user || user.ndid !== ndid || user.isAdmin) return null;
    const next: UserRecord = {
      ...user,
      ...(changes.name !== undefined ? { displayName: changes.name, userName: changes.name } : {}),
      ...(changes.phone !== undefined ? { phone: changes.phone } : {}),
      ...(changes.locations ? { locations: InMemoryUsers.locations(changes.locations) } : {}),
    };
    this.records.set(id, next);
    if (changes.legacyPasswordHash) this.legacyHashes.set(id, changes.legacyPasswordHash);
    return next;
  }

  async removeTeamMember(id: string, ndid: string) {
    const user = this.records.get(id);
    if (!user || user.ndid !== ndid || user.isAdmin) return false;
    return this.records.delete(id);
  }
}

export class InMemoryCredentials implements CredentialStore {
  readonly rows = new Map<string, StoredCredential>();

  async findByUserId(userId: string) {
    return this.rows.get(userId) ?? null;
  }

  async upsert(credential: StoredCredential) {
    this.rows.set(credential.userId, { ...credential });
  }
}

export class InMemoryRefreshTokens implements RefreshTokenStore {
  readonly rows = new Map<string, StoredRefreshToken>();
  /** platform / device stored with each token, by token hash */
  readonly clients = new Map<
    string,
    { platform?: string; deviceId?: string; ip?: string; userAgent?: string; createdAt: Date }
  >();
  private clock = 0;

  async create(token: NewRefreshToken) {
    // strictly increasing times, so "latest token" is well defined like in MongoDB
    const createdAt = new Date(Date.now() + this.clock++);
    this.clients.set(token.tokenHash, {
      platform: token.platform,
      deviceId: token.deviceId,
      ip: token.ip,
      userAgent: token.userAgent,
      createdAt,
    });
    this.rows.set(token.tokenHash, {
      tokenHash: token.tokenHash,
      familyId: token.familyId,
      userId: token.userId,
      audience: token.audience,
      staff: token.staff,
      expiresAt: token.expiresAt,
      revokedAt: null,
      revokedReason: null,
      replacedByHash: null,
    });
  }

  async findByHash(tokenHash: string) {
    const row = this.rows.get(tokenHash);
    return row ? { ...row } : null;
  }

  async markRotated(tokenHash: string, replacedByHash: string) {
    const row = this.rows.get(tokenHash);
    if (!row || row.revokedAt) return false;
    Object.assign(row, { revokedAt: new Date(), revokedReason: "rotated", replacedByHash });
    return true;
  }

  async revokeFamily(familyId: string, reason: RevokeReason) {
    for (const row of this.rows.values()) {
      if (row.familyId === familyId && !row.revokedAt)
        Object.assign(row, { revokedAt: new Date(), revokedReason: reason });
    }
  }

  async revokeAllForUser(userId: string, reason: RevokeReason, exceptFamilyId?: string) {
    for (const row of this.rows.values()) {
      if (row.userId === userId && !row.revokedAt && row.familyId !== exceptFamilyId) {
        Object.assign(row, { revokedAt: new Date(), revokedReason: reason });
      }
    }
  }

  /** Same rules as the aggregation in RefreshTokenRepository.listActive. */
  async listActive(userId: string, audience: string, now: Date, limit: number): Promise<ActiveSession[]> {
    const families = new Map<string, { hash: string; row: StoredRefreshToken }[]>();
    for (const [hash, row] of this.rows) {
      if (row.userId !== userId || row.audience !== audience) continue;
      families.set(row.familyId, [...(families.get(row.familyId) ?? []), { hash, row }]);
    }
    const sessions: ActiveSession[] = [];
    for (const [familyId, tokens] of families) {
      if (!tokens.some(({ row }) => !row.revokedAt && row.expiresAt > now)) continue;
      const withTimes = tokens.map((t) => ({ ...t, client: this.clients.get(t.hash)! }));
      withTimes.sort((a, b) => b.client.createdAt.getTime() - a.client.createdAt.getTime());
      const latest = withTimes[0]!;
      sessions.push({
        sessionId: familyId,
        platform: (latest.client.platform as ActiveSession["platform"] | undefined) ?? "web",
        deviceId: latest.client.deviceId ?? null,
        ip: latest.client.ip ?? null,
        userAgent: latest.client.userAgent ?? null,
        startedAt: withTimes.at(-1)!.client.createdAt,
        lastActiveAt: latest.client.createdAt,
        expiresAt: new Date(Math.max(...tokens.map((t) => t.row.expiresAt.getTime()))),
      });
    }
    return sessions.sort((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime()).slice(0, limit);
  }

  async revokeFamilyOfUser(familyId: string, userId: string, reason: RevokeReason) {
    let changed = false;
    for (const row of this.rows.values()) {
      if (row.familyId === familyId && row.userId === userId && !row.revokedAt) {
        Object.assign(row, { revokedAt: new Date(), revokedReason: reason });
        changed = true;
      }
    }
    return changed;
  }

  /** Pretend a token was revoked long ago (to step past the parallel-refresh grace window). */
  age(tokenHash: string, ms: number) {
    const row = this.rows.get(tokenHash);
    if (row?.revokedAt) row.revokedAt = new Date(row.revokedAt.getTime() - ms);
  }
}

/** auth_login_challenges in memory, with the same atomic rules as LoginChallengeRepository. */
export class InMemoryLoginChallenges implements LoginChallengeStore {
  readonly rows = new Map<string, LoginChallenge & { createdAt: Date }>();

  async create(challenge: NewLoginChallenge) {
    this.rows.set(challenge.id, {
      ...challenge,
      attempts: 0,
      sends: 1,
      consumedAt: null,
      createdAt: challenge.lastSentAt,
    });
  }

  async find(id: string) {
    const row = this.rows.get(id);
    if (!row) return null;
    const { createdAt: _createdAt, ...challenge } = row;
    return { ...challenge, signup: challenge.signup ? { ...challenge.signup } : null };
  }

  async recordAttempt(id: string, maxAttempts: number) {
    const row = this.rows.get(id);
    if (!row || row.consumedAt || row.attempts >= maxAttempts) return false;
    row.attempts += 1;
    return true;
  }

  async consume(id: string, at: Date) {
    const row = this.rows.get(id);
    if (!row || row.consumedAt) return false;
    row.consumedAt = at;
    return true;
  }

  async replaceCode(id: string, code: LoginCodeReplacement, sentBefore: Date, maxSends: number, now: Date) {
    const row = this.rows.get(id);
    if (!row || row.consumedAt || row.expiresAt <= now || row.lastSentAt > sentBefore || row.sends >= maxSends)
      return false;
    Object.assign(row, code, { sends: row.sends + 1 });
    return true;
  }

  async delete(id: string) {
    this.rows.delete(id);
  }

  async sendsSince(email: string, since: Date) {
    let total = 0;
    for (const row of this.rows.values()) if (row.email === email && row.createdAt >= since) total += row.sends;
    return total;
  }

  /** Move a challenge back in time (to step past the resend wait, the expiry or the hour). */
  age(id: string, ms: number) {
    const row = this.rows.get(id);
    if (!row) return;
    row.lastSentAt = new Date(row.lastSentAt.getTime() - ms);
    row.expiresAt = new Date(row.expiresAt.getTime() - ms);
    row.createdAt = new Date(row.createdAt.getTime() - ms);
  }
}

/** Keeps every email instead of sending it. */
export class FakeMailbox implements Mailer {
  readonly sent: MailMessage[] = [];
  readonly delivers = true;
  failing = false;

  async send(message: MailMessage) {
    if (this.failing) throw new Error("smtp down");
    this.sent.push(message);
  }

  /** The code in the most recent email to this address (or to anyone). */
  codeFor(to?: string): string {
    const mail = [...this.sent].reverse().find((m) => !to || m.to === to.toLowerCase());
    const code = /\b(\d{6})\b/.exec(mail?.text ?? "")?.[1];
    if (!code) throw new Error(`no email with a code${to ? ` to ${to}` : ""}`);
    return code;
  }

  countTo(to: string): number {
    return this.sent.filter((m) => m.to === to.toLowerCase()).length;
  }
}

/** Accepts tokens of the form "google:<email>:<sub>[:unverified]" (any client id). */
export class FakeGoogle implements GoogleIdentityVerifier {
  async verify(idToken: string): Promise<GoogleIdentity> {
    const [prefix, email, sub, flag] = idToken.split(":");
    if (prefix !== "google" || !email || !sub) throw new Error("bad token");
    return { email, sub, emailVerified: flag !== "unverified", name: "Google User", hostedDomain: null };
  }
}
