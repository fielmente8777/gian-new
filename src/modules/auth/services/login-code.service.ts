import { createHash, randomInt, randomUUID, timingSafeEqual } from "node:crypto";

import type { Logger } from "../../../shared/logger/logger.js";
import { LOGIN_CODE_DIGITS, LOGIN_CODE_HOURLY_WINDOW_MS } from "../constants/auth.constants.js";
import {
  OtpAttemptsExceededError,
  OtpExpiredError,
  OtpHourlyLimitError,
  OtpInvalidError,
  OtpResendUnavailableError,
  OtpSendFailedError,
} from "../errors/auth.errors.js";
import type { ChallengePurpose, LoginChallenge, LoginChallengeStore, NewLoginChallenge } from "../types/auth.types.js";
import type { LoginCodeMailer } from "./login-code.mailer.js";

export interface LoginCodeSettings {
  ttlSeconds: number;
  maxAttempts: number;
  resendSeconds: number;
  maxSends: number;
  maxPerHour: number;
}

/** What to create a code for. The service adds the id, the code and the times. */
export type CodeRequest = Omit<NewLoginChallenge, "id" | "codeHash" | "lastSentAt" | "expiresAt">;

/** What the client is told after a code was sent. */
export interface IssuedCode {
  challengeId: string;
  purpose: ChallengePurpose;
  /** "ow***@hotel.com": enough for the person to recognise their address, not to learn it */
  sentTo: string;
  expiresAt: Date;
  resendAfterSeconds: number;
}

/**
 * Emailed one-time codes, the second step of every login (and of sign-up and password reset).
 *
 * - Codes are random, single use, short lived, and only their hash is stored (salted with the
 *   challenge id, so the same code never hashes the same twice).
 * - Wrong attempts are counted per challenge and never reset; a new code gives no new guesses.
 * - An address gets at most AUTH_OTP_MAX_PER_HOUR codes an hour, over all its challenges.
 * - A decoy (code asked for an unknown email) goes through every step a real one does, so
 *   the answers do not reveal which emails have accounts, but it is never sent and no code
 *   ever matches it.
 */
export class LoginCodeService {
  constructor(
    private readonly store: LoginChallengeStore,
    private readonly mail: LoginCodeMailer,
    private readonly settings: LoginCodeSettings,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async issue(request: CodeRequest): Promise<IssuedCode> {
    const email = request.email.trim().toLowerCase();
    await this.assertHourlyLimit(email);

    const id = randomUUID();
    const code = LoginCodeService.generateCode();
    const now = this.now();
    const expiresAt = this.expiryFrom(now);
    await this.store.create({ ...request, email, id, codeHash: this.hash(id, code), lastSentAt: now, expiresAt });

    if (!request.decoy) {
      try {
        await this.mail.send(email, code, request.purpose, this.settings.ttlSeconds);
      } catch (error) {
        // nothing is left behind that the person cannot use
        await this.store.delete(id);
        this.logger.error({ err: error, challengeId: id, purpose: request.purpose }, "login code email failed");
        throw new OtpSendFailedError(error);
      }
    }
    this.logger.info(
      { challengeId: id, purpose: request.purpose, method: request.method, decoy: request.decoy },
      "login code issued",
    );
    return this.answer(id, request.purpose, email, expiresAt);
  }

  /** A new code replaces the old one, which stops working at once. */
  async resend(id: string, purposes: readonly ChallengePurpose[]): Promise<IssuedCode> {
    const challenge = await this.active(id, purposes);
    await this.assertHourlyLimit(challenge.email);

    const code = LoginCodeService.generateCode();
    const now = this.now();
    const expiresAt = this.expiryFrom(now);
    const sentBefore = new Date(now.getTime() - this.settings.resendSeconds * 1000);
    const replaced = await this.store.replaceCode(
      id,
      { codeHash: this.hash(id, code), lastSentAt: now, expiresAt },
      sentBefore,
      this.settings.maxSends,
      now,
    );
    if (!replaced) throw new OtpResendUnavailableError();

    if (!challenge.decoy) {
      try {
        await this.mail.send(challenge.email, code, challenge.purpose, this.settings.ttlSeconds);
      } catch (error) {
        this.logger.error({ err: error, challengeId: id }, "login code email failed on resend");
        throw new OtpSendFailedError(error);
      }
    }
    this.logger.info({ challengeId: id, purpose: challenge.purpose }, "login code resent");
    return this.answer(id, challenge.purpose, challenge.email, expiresAt);
  }

  /**
   * Checks the code and uses the challenge up. Returns the challenge, so the caller knows
   * what it unlocks. A code meant for another step (e.g. a reset code at login) is refused
   * before an attempt is counted.
   */
  async verify(id: string, code: string, purposes: readonly ChallengePurpose[]): Promise<LoginChallenge> {
    const challenge = await this.active(id, purposes);
    const maxAttempts = this.settings.maxAttempts;
    if (!(await this.store.recordAttempt(id, maxAttempts))) throw new OtpAttemptsExceededError();

    if (challenge.decoy || !LoginCodeService.matches(this.hash(id, code), challenge.codeHash)) {
      const attemptsLeft = maxAttempts - challenge.attempts - 1;
      this.logger.info({ challengeId: id, attemptsLeft }, "wrong login code");
      if (attemptsLeft <= 0) throw new OtpAttemptsExceededError();
      throw new OtpInvalidError(attemptsLeft);
    }
    if (!(await this.store.consume(id, this.now()))) throw new OtpExpiredError();
    return challenge;
  }

  /** The challenge, while its code can still be used for one of these purposes. */
  private async active(id: string, purposes: readonly ChallengePurpose[]): Promise<LoginChallenge> {
    const challenge = await this.store.find(id);
    if (
      !challenge ||
      challenge.consumedAt ||
      challenge.expiresAt.getTime() <= this.now().getTime() ||
      !purposes.includes(challenge.purpose)
    ) {
      throw new OtpExpiredError();
    }
    return challenge;
  }

  private async assertHourlyLimit(email: string): Promise<void> {
    const since = new Date(this.now().getTime() - LOGIN_CODE_HOURLY_WINDOW_MS);
    if ((await this.store.sendsSince(email, since)) >= this.settings.maxPerHour) {
      this.logger.warn({ email: LoginCodeService.mask(email) }, "login code hourly limit reached");
      throw new OtpHourlyLimitError();
    }
  }

  private answer(id: string, purpose: ChallengePurpose, email: string, expiresAt: Date): IssuedCode {
    return {
      challengeId: id,
      purpose,
      sentTo: LoginCodeService.mask(email),
      expiresAt,
      resendAfterSeconds: this.settings.resendSeconds,
    };
  }

  private expiryFrom(now: Date): Date {
    return new Date(now.getTime() + this.settings.ttlSeconds * 1000);
  }

  private hash(id: string, code: string): string {
    return createHash("sha256").update(`${id}:${code}`).digest("base64url");
  }

  static generateCode(): string {
    return String(randomInt(0, 10 ** LOGIN_CODE_DIGITS)).padStart(LOGIN_CODE_DIGITS, "0");
  }

  private static matches(a: string, b: string): boolean {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    return left.length === right.length && timingSafeEqual(left, right);
  }

  /** "owner@hotel.com" → "ow***@hotel.com"; very short names keep one letter: "a***@x.com" */
  static mask(email: string): string {
    const at = email.lastIndexOf("@");
    if (at <= 0) return "***";
    const name = email.slice(0, at);
    return `${name.slice(0, name.length > 2 ? 2 : 1)}***${email.slice(at)}`;
  }
}
