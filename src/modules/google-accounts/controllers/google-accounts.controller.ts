import { randomBytes } from "node:crypto";

import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { GmailConnectBody, OAuthCallbackQuery } from "../dtos/google-accounts.dto.js";
import type { DriveResult, GoogleAccountsService } from "../services/google-accounts.service.js";

/** /api/v1/gmail/* and /api/v1/google-drive/*. HTTP only. */
export class GoogleAccountsController extends BaseController {
  constructor(private readonly accounts: GoogleAccountsService) {
    super();
  }

  async gmailConnect(req: Request, res: Response): Promise<void> {
    const { hid } = req.body as GmailConnectBody;
    this.ok(res, await this.accounts.gmailStart(AuthContext.of(req), hid, req.get("origin")));
  }

  async gmailCallback(req: Request, res: Response): Promise<void> {
    res.setHeader("Cache-Control", "no-store");
    res.redirect(302, await this.accounts.gmailCallback(req.validated?.query as OAuthCallbackQuery));
  }

  async driveStatus(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.accounts.driveStatus(AuthContext.of(req)));
  }

  async driveConnect(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.accounts.driveStart(AuthContext.of(req), req.get("origin")));
  }

  async driveCallback(req: Request, res: Response): Promise<void> {
    const result = await this.accounts.driveCallback(req.validated?.query as OAuthCallbackQuery);
    const nonce = randomBytes(16).toString("base64");
    res.status(result.ok ? 200 : 400);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    // the window must keep its opener to report back
    res.setHeader("Cross-Origin-Opener-Policy", "unsafe-none");
    res.setHeader(
      "Content-Security-Policy",
      `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
    );
    res.type("html").send(GoogleAccountsController.drivePage(result, nonce));
  }

  async driveDisconnect(req: Request, res: Response): Promise<void> {
    await this.accounts.driveDisconnect(AuthContext.of(req));
    this.ok(res, { message: "Google Drive disconnected." });
  }

  /** The Drive sign-in window: tells the dashboard how it went (the same message gian sent), and closes. */
  private static drivePage({ ok, origin, message }: DriveResult, nonce: string): string {
    const json = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");
    const escape = (text: string) =>
      text.replace(
        /[&<>"']/g,
        (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] as string,
      );
    const payload = { type: "google-drive-oauth", status: ok ? "connected" : "error", message };
    return (
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Google Drive</title>` +
      `<style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f8fafc;color:#0f172a}` +
      `main{max-width:420px;padding:24px;text-align:center}h1{font-size:18px;margin:0 0 8px}p{color:#475569;font-size:14px;margin:0}</style></head>` +
      `<body><main><h1>${ok ? "Google Drive connected" : "Google Drive not connected"}</h1><p>${escape(message)}</p>` +
      `<p style="margin-top:12px">You can close this window.</p></main>` +
      `<script nonce="${nonce}">try{if(window.opener){window.opener.postMessage(${json(payload)},${json(origin)});}}catch(e){}` +
      `setTimeout(function(){try{window.close();}catch(e){}},${ok ? 1200 : 4000});</script></body></html>`
    );
  }
}
