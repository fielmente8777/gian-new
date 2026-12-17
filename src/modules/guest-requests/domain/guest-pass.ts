import { createHmac, timingSafeEqual } from "node:crypto";

import type { GuestClaims } from "../types/guest-requests.types.js";

/**
 * The pass a guest gets on the GRM site after logging in with their room number or booking id.
 * It names the property, room, guest and phone, so a guest can only raise and read requests for
 * themselves, and can't be edited to read another guest's.
 *
 *   pass = base64url(JSON claims) + "." + base64url(HMAC-SHA256(secret, that first part))
 */
export class GuestPass {
  constructor(private readonly secret: string) {}

  issue(claims: GuestClaims): string {
    const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
    return `${payload}.${this.sign(payload)}`;
  }

  /** The claims, or null when the pass was changed, is malformed or has expired. */
  verify(pass: string | undefined, now: Date): GuestClaims | null {
    if (!pass || pass.length > 2000) return null;
    const [payload, signature] = pass.split(".");
    if (!payload || !signature) return null;
    const expected = Buffer.from(this.sign(payload));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    try {
      const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as GuestClaims;
      if (typeof claims?.ndid !== "string" || typeof claims.hid !== "string" || typeof claims.expiresAt !== "number") return null;
      return claims.expiresAt > now.getTime() ? claims : null;
    } catch {
      return null;
    }
  }

  private sign(payload: string): string {
    return createHmac("sha256", this.secret).update(payload).digest("base64url");
  }
}
