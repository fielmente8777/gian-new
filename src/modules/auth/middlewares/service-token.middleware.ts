import { createHash, timingSafeEqual } from "node:crypto";

import type { RequestHandler } from "express";

import { RouteDocs } from "../../../shared/docs/route-doc.js";
import { ServiceUnavailableError, UnauthorizedError } from "../../../shared/errors/http-errors.js";
import { AuthContext } from "../types/auth-context.js";
import "../types/auth.types.js";

const NDID = /^[A-Za-z0-9-]{3,64}$/;

/**
 * Lets one of our own servers (gian) read an account's data with a shared secret instead of a
 * user's login, for work no user is signed in for, such as the monthly report email.
 *
 * The caller sends `X-Internal-Token: <secret>` and `X-Account-Ndid: <ndid>`. The request then
 * runs as the owner of that account, so the normal checks still apply (a hid must belong to
 * the ndid). The secret is GIAN_INTERNAL_TOKEN, the same value as INTERNAL_API_TOKEN in gian.
 * No secret set: every call answers 503, so nothing is open by accident.
 */
export class ServiceTokenMiddleware {
  private readonly digest: Buffer | null;

  constructor(secret: string | undefined, private readonly caller = "gian") {
    this.digest = secret ? ServiceTokenMiddleware.hash(secret) : null;
  }

  get enabled(): boolean {
    return this.digest !== null;
  }

  asAccountOwner(): RequestHandler {
    const handler: RequestHandler = (req, _res, next) => {
      if (!this.digest) {
        throw new ServiceUnavailableError("Server-to-server calls are not set up (GIAN_INTERNAL_TOKEN).", {
          code: "INTERNAL_NOT_CONFIGURED",
        });
      }
      const sent = req.get("x-internal-token") ?? "";
      if (!sent || !timingSafeEqual(ServiceTokenMiddleware.hash(sent), this.digest)) {
        throw new UnauthorizedError("Wrong or missing X-Internal-Token.", { code: "INTERNAL_TOKEN_INVALID" });
      }
      const ndid = (req.get("x-account-ndid") ?? "").trim();
      if (!NDID.test(ndid)) throw new UnauthorizedError("X-Account-Ndid is missing.", { code: "INTERNAL_ACCOUNT_MISSING" });
      req.auth = new AuthContext({
        userId: `service:${this.caller}`,
        ndid,
        email: `${this.caller}@service.eazotel.com`,
        role: "service",
        isAdmin: true,
        perms: [],
        props: [],
        isStaff: false,
        actor: null,
        source: "access",
        sessionId: null,
      });
      next();
    };
    return RouteDocs.describe(handler, {
      bearer: false,
      errors: {
        401: "INTERNAL_TOKEN_INVALID, INTERNAL_ACCOUNT_MISSING",
        503: "INTERNAL_NOT_CONFIGURED",
      },
    });
  }

  /** both sides hashed, so the compare takes the same time whatever the length */
  private static hash(value: string): Buffer {
    return createHash("sha256").update(value).digest();
  }
}
