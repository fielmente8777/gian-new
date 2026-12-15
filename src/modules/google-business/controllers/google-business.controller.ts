import { randomBytes } from "node:crypto";

import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type {
  CallbackQuery,
  GoogleAccountParams,
  LocationInput,
  PostReplyBody,
  ReviewIdInput,
  ReviewsQuery,
  SettingsBody,
} from "../dtos/google-business.dto.js";
import type { GoogleBusinessService, SignInResult } from "../services/google-business.service.js";

/** /api/v1/google-business/*. HTTP only. */
export class GoogleBusinessController extends BaseController {
  constructor(private readonly business: GoogleBusinessService) {
    super();
  }

  async connect(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.business.start(AuthContext.of(req), req.get("origin")));
  }

  async callback(req: Request, res: Response): Promise<void> {
    const result = await this.business.callback(req.validated?.query as CallbackQuery);
    const nonce = randomBytes(16).toString("base64");
    // helmet's defaults would cut this window off from the dashboard that opened it
    res.setHeader("Cross-Origin-Opener-Policy", "unsafe-none");
    res.setHeader(
      "Content-Security-Policy",
      `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`,
    );
    res.setHeader("Cache-Control", "no-store");
    res.type("html").send(GoogleBusinessController.page(result, nonce));
  }

  async listConnections(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.business.connections(AuthContext.of(req)));
  }

  async disconnect(req: Request, res: Response): Promise<void> {
    const { googleAccountId } = req.validated?.params as GoogleAccountParams;
    await this.business.disconnect(AuthContext.of(req), googleAccountId);
    this.noContent(res);
  }

  async locations(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.business.locations(AuthContext.of(req)));
  }

  async syncLocations(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.business.syncLocations(AuthContext.of(req)));
  }

  async reviews(req: Request, res: Response): Promise<void> {
    const { locationId, filter, page, limit } = req.validated?.query as ReviewsQuery;
    const result = await this.business.reviews(AuthContext.of(req), locationId, filter, page, limit);
    this.ok(res, { ...result, totalPages: Math.max(1, Math.ceil(result.total / limit)) });
  }

  async syncReviews(req: Request, res: Response): Promise<void> {
    const { locationId } = req.body as LocationInput;
    this.ok(res, await this.business.syncReviews(AuthContext.of(req), locationId));
  }

  async draftReply(req: Request, res: Response): Promise<void> {
    const { reviewId } = req.body as ReviewIdInput;
    this.ok(res, await this.business.draftReply(AuthContext.of(req), reviewId));
  }

  async postReply(req: Request, res: Response): Promise<void> {
    const { reviewId, text } = req.body as PostReplyBody;
    await this.business.postReply(AuthContext.of(req), reviewId, text);
    this.noContent(res);
  }

  async settings(req: Request, res: Response): Promise<void> {
    const { locationId } = req.validated?.query as LocationInput;
    this.ok(res, await this.business.settings(AuthContext.of(req), locationId));
  }

  async saveSettings(req: Request, res: Response): Promise<void> {
    const { locationId, ...changes } = req.body as SettingsBody;
    this.ok(res, await this.business.saveSettings(AuthContext.of(req), locationId, changes));
  }

  /** The sign-in window: tells the dashboard how it went, and closes. */
  private static page({ origin, message }: SignInResult, nonce: string): string {
    const json = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");
    const text =
      message.type === "GOOGLE_BUSINESS_CONNECTED"
        ? "Google Business Profile is connected. You can close this window."
        : "Google Business Profile was not connected. Close this window and try again.";
    return (
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Google sign-in</title></head><body><p>${text}</p>` +
      `<script nonce="${nonce}">if(window.opener){window.opener.postMessage(${json(message)},${json(origin)});}setTimeout(function(){window.close();},800);</script>` +
      `</body></html>`
    );
  }
}
