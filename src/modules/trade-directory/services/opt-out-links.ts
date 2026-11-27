import { createHmac, timingSafeEqual } from "node:crypto";

/** Signed "stop emails" links in outreach emails, so a partner can opt out without logging in. */
export class OptOutLinks {
  constructor(
    private readonly secret: string,
    private readonly publicUrl: string,
  ) {}

  url(partnerId: string): string {
    const base = this.publicUrl.replace(/\/+$/, "");
    return `${base}/trade-directory/opt-out?p=${partnerId}&s=${this.sign(partnerId)}`;
  }

  verify(partnerId: string, signature: string): boolean {
    const expected = Buffer.from(this.sign(partnerId));
    const given = Buffer.from(signature);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  private sign(partnerId: string): string {
    return createHmac("sha256", this.secret).update(`trade-optout:${partnerId}`).digest("base64url").slice(0, 32);
  }
}
