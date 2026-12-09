import { createHash, randomInt, timingSafeEqual } from "node:crypto";

import { HotelSettings } from "../domain/nexon-hotel.js";
import { EngineError } from "../errors/engine.errors.js";
import type { EngineStore } from "../repositories/engine-store.repository.js";
import type { HotelStore } from "../repositories/hotel.repository.js";
import type { SettingsActor } from "../types/engine-settings.types.js";
import type { EngineNotifier } from "./engine-notifier.js";
import { EngineSettingsService, type SettingsAudience } from "./engine-settings.service.js";
import { GuestService } from "./guest.service.js";

const CODE_MINUTES = 10;
const RESEND_SECONDS = 30;
const MAX_ATTEMPTS = 5;
const MAX_SENDS_PER_HOUR = 5;

/** What the code is for: reading the saved keys, or replacing them. */
export type KeysPurpose = "view" | "change";

/** The person asking: the code goes to their own login email. */
export interface KeysRequester {
  /** the login (or the Eazotel staff member who switched into the account) */
  id: string;
  email: string;
  actor: SettingsActor;
}

export interface PaymentKeysDeps {
  hotels: Pick<HotelStore, "setup">;
  settings: EngineSettingsService;
  store: Pick<EngineStore, "code" | "saveCode" | "codeAttempt" | "dropCode">;
  notifier: Pick<EngineNotifier, "keysCode">;
  /** logs who read or changed the keys (never the secret) */
  audit: (event: { ndid: string; hid: string; action: "payment_keys.viewed" | "payment_keys.changed"; by: string }) => void;
  now: () => Date;
}

/**
 * The hotel's Razorpay keys on the Payment Gateway page. Reading the saved secret or replacing
 * the keys needs a 6-digit code sent to the email of the person signed in, so a borrowed
 * laptop or a leaked session alone can't read the secret or send the hotel's payments to
 * someone else's account. Codes are stored hashed, one purpose each, 10 minutes, 5 tries,
 * one email per 30 s and 5 per hour (the same rules as the guest login codes).
 */
export class PaymentKeysService {
  constructor(private readonly deps: PaymentKeysDeps) {}

  private static key(purpose: KeysPurpose, ndid: string, hid: string, who: string): string {
    return `paykeys:${purpose}:${ndid}:${hid}:${who}`;
  }

  private static hash(key: string, code: string): string {
    return createHash("sha256").update(`${key}:${code}`).digest("hex");
  }

  private static same(a: string, b: string): boolean {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
  }

  async sendCode(ndid: string, hid: string, purpose: KeysPurpose, who: KeysRequester): Promise<{ sentTo: string; resendAfterSeconds: number }> {
    const email = who.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw EngineError.invalidSettings("Your login has no email address to send a code to.");
    const setup = await this.deps.hotels.setup(ndid, hid);
    if (!setup) throw EngineError.propertyNotFound();
    if (purpose === "view" && !new HotelSettings(setup).razorpay) throw EngineError.invalidSettings("No Razorpay keys are saved for this property yet.");

    const key = PaymentKeysService.key(purpose, ndid, hid, who.id);
    const now = this.deps.now();
    const prev = await this.deps.store.code(key);
    if (prev) {
      const since = now.getTime() - new Date(prev.sentAt).getTime();
      if (since < RESEND_SECONDS * 1000) throw EngineError.tooSoon(Math.ceil(RESEND_SECONDS - since / 1000));
    }
    const sameHour = !!prev && now.getTime() - new Date(prev.hourStartedAt).getTime() < 3_600_000;
    const sends = sameHour ? prev!.sendsThisHour + 1 : 1;
    if (sends > MAX_SENDS_PER_HOUR) throw EngineError.tooManyCodes();
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    await this.deps.store.saveCode({
      key,
      codeHash: PaymentKeysService.hash(key, code),
      email,
      name: null,
      attempts: 0,
      sentAt: now,
      sendsThisHour: sends,
      hourStartedAt: sameHour ? prev!.hourStartedAt : now,
      expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000),
    });
    const hotel = EngineSettingsService.toView(setup, "hotel").name;
    try {
      await this.deps.notifier.keysCode(hotel, email, code, purpose);
    } catch {
      await this.deps.store.dropCode(key);
      throw EngineError.emailUnavailable();
    }
    return { sentTo: GuestService.maskEmail(email), resendAfterSeconds: RESEND_SECONDS };
  }

  /** The saved Key ID and Key Secret, after the "view" code. */
  async reveal(ndid: string, hid: string, code: string, who: KeysRequester): Promise<{ keyId: string; keySecret: string }> {
    await this.checkCode(PaymentKeysService.key("view", ndid, hid, who.id), code);
    const setup = await this.deps.hotels.setup(ndid, hid);
    const keys = setup ? new HotelSettings(setup).razorpay : null;
    if (!keys) throw EngineError.invalidSettings("No Razorpay keys are saved for this property yet.");
    this.deps.audit({ ndid, hid, action: "payment_keys.viewed", by: who.actor.email ?? who.id });
    return { keyId: keys.keyId, keySecret: keys.keySecret };
  }

  /** Replaces both keys, after the "change" code. The code is checked before the keys, so a wrong key doesn't burn it. */
  async change(
    ndid: string,
    hid: string,
    body: { code: string; keyId: string; keySecret: string },
    who: KeysRequester,
    audience: SettingsAudience = "hotel",
  ) {
    const keyId = String(body.keyId ?? "").trim();
    const keySecret = String(body.keySecret ?? "").trim();
    if (!/^rzp_(live|test)_[A-Za-z0-9]+$/.test(keyId)) throw EngineError.invalidSettings("A Razorpay Key ID starts with rzp_live_ or rzp_test_.");
    if (!/^[A-Za-z0-9]{16,64}$/.test(keySecret)) throw EngineError.invalidSettings("That doesn't look like a Razorpay Key Secret.");
    await this.checkCode(PaymentKeysService.key("change", ndid, hid, who.id), body.code);
    const { settings } = await this.deps.settings.update(ndid, hid, { razorpayKeyId: keyId, razorpayKeySecret: keySecret }, who.actor, audience);
    this.deps.audit({ ndid, hid, action: "payment_keys.changed", by: who.actor.email ?? who.id });
    return settings;
  }

  private async checkCode(key: string, code: string): Promise<void> {
    const stored = await this.deps.store.code(key);
    if (!stored) throw EngineError.otpRequired();
    if (new Date(stored.expiresAt).getTime() < this.deps.now().getTime()) throw EngineError.codeExpired();
    if (stored.attempts >= MAX_ATTEMPTS) {
      await this.deps.store.dropCode(key);
      throw EngineError.codeExpired();
    }
    const given = String(code ?? "");
    if (!/^\d{6}$/.test(given) || !PaymentKeysService.same(stored.codeHash, PaymentKeysService.hash(key, given))) {
      await this.deps.store.codeAttempt(key);
      throw EngineError.invalidCode();
    }
    await this.deps.store.dropCode(key);
  }
}
