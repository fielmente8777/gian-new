import { createHmac, timingSafeEqual } from "node:crypto";

import { ForbiddenError, UnauthorizedError } from "../../../shared/errors/http-errors.js";
import type { Logger } from "../../../shared/logger/logger.js";

const FORWARD_TIMEOUT_MS = 10_000;

export interface MetaWebhookSettings {
  appSecret: string;
  verifyToken: string;
  /** gian's webhook URL */
  forwardUrl: string;
}

/** Sends a verified call on; tests replace it. */
export type Forward = (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number }>;

/**
 * Meta's webhook (lead forms, WhatsApp, Instagram) on this server, ready for when Meta's webhook
 * URL is moved here. Until the lead and message handling moves too, it only checks that the call
 * really is Meta's (X-Hub-Signature-256 over the exact bytes) and passes it to gian unchanged,
 * signature included, so gian handles it exactly as if Meta had called it.
 *
 * Meta retries a delivery that did not get a 2xx, so a failed pass-on answers 502.
 */
export class MetaWebhookService {
  constructor(
    private readonly settings: MetaWebhookSettings,
    private readonly logger: Logger,
    private readonly forward: Forward = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS) }),
  ) {}

  /** Meta's subscription check: answers the challenge when the verify token matches. */
  verify(query: { "hub.mode"?: string; "hub.verify_token"?: string; "hub.challenge"?: string }): string {
    const token = query["hub.verify_token"] ?? "";
    if (query["hub.mode"] !== "subscribe" || !MetaWebhookService.same(token, this.settings.verifyToken)) {
      throw new ForbiddenError("Verify token does not match", { code: "META_WEBHOOK_VERIFY_FAILED" });
    }
    return query["hub.challenge"] ?? "";
  }

  /** true when gian took it; false means Meta should retry. */
  async relay(rawBody: Buffer | undefined, signature: string | undefined): Promise<boolean> {
    if (!rawBody || !signature || !this.signed(rawBody, signature)) {
      throw new UnauthorizedError("Not signed by Meta", { code: "META_WEBHOOK_SIGNATURE_INVALID" });
    }
    try {
      const res = await this.forward(this.settings.forwardUrl, {
        method: "POST",
        headers: { "content-type": "application/json", "x-hub-signature-256": signature },
        body: new Uint8Array(rawBody),
      });
      if (!res.ok) this.logger.warn({ status: res.status }, "meta webhook: gian did not accept the call");
      return res.ok;
    } catch (err) {
      this.logger.error({ err }, "meta webhook: gian unreachable");
      return false;
    }
  }

  private signed(rawBody: Buffer, signature: string): boolean {
    const expected = `sha256=${createHmac("sha256", this.settings.appSecret).update(rawBody).digest("hex")}`;
    return MetaWebhookService.same(signature, expected);
  }

  private static same(a: string, b: string): boolean {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
  }
}
