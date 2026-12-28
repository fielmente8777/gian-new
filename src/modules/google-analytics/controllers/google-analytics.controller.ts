import { randomBytes } from "node:crypto";

import type { Request, RequestHandler, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type {
  CallbackQuery,
  ChoosePropertyBody,
  HidInput,
  ReportQuery,
  SearchConsoleBody,
} from "../dtos/google-analytics.dto.js";
import type { ReportName } from "../services/analytics-reports.js";
import type { AnalyticsService } from "../services/analytics.service.js";
import type { ConnectService, SignInResult } from "../services/connect.service.js";
import type { SearchConsoleService } from "../services/search-console.service.js";

/** /api/v1/google/*. HTTP only. */
export class GoogleAnalyticsController extends BaseController {
  constructor(
    private readonly connection: ConnectService,
    private readonly analytics: AnalyticsService,
    private readonly search: SearchConsoleService,
  ) {
    super();
  }

  async status(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.connection.status(AuthContext.of(req), GoogleAnalyticsController.hid(req)));
  }

  async connect(req: Request, res: Response): Promise<void> {
    const { hid } = req.body as HidInput;
    this.ok(res, await this.connection.start(AuthContext.of(req), hid, req.get("origin")));
  }

  async callback(req: Request, res: Response): Promise<void> {
    const result = await this.connection.callback(req.validated?.query as CallbackQuery);
    const nonce = randomBytes(16).toString("base64");
    // helmet's defaults would cut this window off from the dashboard that opened it
    res.setHeader("Cross-Origin-Opener-Policy", "unsafe-none");
    res.setHeader(
      "Content-Security-Policy",
      `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`,
    );
    res.setHeader("Cache-Control", "no-store");
    res.type("html").send(GoogleAnalyticsController.page(result, nonce));
  }

  async properties(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.connection.properties(AuthContext.of(req), GoogleAnalyticsController.hid(req)));
  }

  async choose(req: Request, res: Response): Promise<void> {
    const { hid, propertyId } = req.body as ChoosePropertyBody;
    this.ok(res, await this.connection.choose(AuthContext.of(req), hid, propertyId));
  }

  async disconnect(req: Request, res: Response): Promise<void> {
    await this.connection.disconnect(AuthContext.of(req), GoogleAnalyticsController.hid(req));
    this.noContent(res);
  }

  async overview(req: Request, res: Response): Promise<void> {
    const { hid, ...range } = req.validated?.query as ReportQuery;
    const { connection, result } = await this.analytics.report(AuthContext.of(req), hid, "overview", range);
    const website = await this.search.website(connection);
    this.ok(res, { ...result, email: connection.email, activePropertyId: connection.propertyId, website });
  }

  /** The handler of one of the other reports. */
  report(name: ReportName): RequestHandler {
    return async (req, res) => {
      const { hid, ...range } = req.validated?.query as ReportQuery;
      const { result } = await this.analytics.report(AuthContext.of(req), hid, name, range);
      this.ok(res, result);
    };
  }

  async searchSettings(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.search.settings(AuthContext.of(req), GoogleAnalyticsController.hid(req)));
  }

  async saveSearchSettings(req: Request, res: Response): Promise<void> {
    const { hid, domain, type } = req.body as SearchConsoleBody;
    this.ok(res, await this.search.save(AuthContext.of(req), hid, domain, type));
  }

  async searchQueries(req: Request, res: Response): Promise<void> {
    const { hid, ...range } = req.validated?.query as ReportQuery;
    this.ok(res, await this.search.queries(AuthContext.of(req), hid, range));
  }

  private static hid(req: Request): string {
    return (req.validated?.query as HidInput).hid;
  }

  /** The sign-in window: tells the dashboard how it went, and closes. */
  private static page({ origin, message }: SignInResult, nonce: string): string {
    // "<" escaped, so nothing in the values can end the script
    const json = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");
    const text =
      message.type === "GOOGLE_OAUTH_SUCCESS"
        ? "Google is connected. You can close this window."
        : "Google was not connected. Close this window and try again.";
    return (
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Google sign-in</title></head><body><p>${text}</p>` +
      `<script nonce="${nonce}">if(window.opener){window.opener.postMessage(${json(message)},${json(origin)});window.close();}</script>` +
      `</body></html>`
    );
  }
}
