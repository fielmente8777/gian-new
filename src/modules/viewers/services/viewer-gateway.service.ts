import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";

import type { Request, Response } from "express";

import type { Logger } from "../../../shared/logger/logger.js";
import type { ViewerService } from "../constants/viewer-access.js";
import { ViewerNoAccessError, ViewerUpstreamError, ViewOnlyError } from "../errors/viewers.errors.js";
import type { BackendTokens, ViewerAccount } from "../types/viewers.types.js";
import { ViewerAccessPolicy } from "./viewer-access.policy.js";
import { ViewerActivity } from "./viewer-activity.service.js";

export interface GatewayConfig {
  /** where each service lives: core = nexon, node = gian */
  upstreams: Record<ViewerService, string>;
  timeoutMs: number;
}

/** The query parameter a view-only token may travel in, for <audio>/<img> links that can't send headers. */
export const VIEWER_TOKEN_PARAM = "viewer_token";

// request headers passed on; everything else (cookies, method overrides, forwarding headers) is dropped
const FORWARDED_REQUEST_HEADERS = ["accept", "accept-language", "content-type"];
// response headers passed back
const FORWARDED_RESPONSE_HEADERS = ["content-type", "content-disposition", "cache-control", "etag", "last-modified"];
// answers read as text (and checked for the backend token) up to this size; bigger ones stream
const MAX_TEXT_BYTES = 60 * 1024 * 1024;
const TEXT_TYPES = /^(application\/(json|xml|javascript)|text\/)/i;
// backend tokens are reused until this long before they expire
const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;

/**
 * The read-only gateway: `/api/v1/viewer/proxy/<core|node>/<the dashboard's usual path>`.
 *
 * The dashboard, signed in as a view-only login, sends every request here instead of to nexon
 * or gian. For each one:
 * 1. the policy decides (GET/HEAD, a few POST reads; never a path that changes data);
 * 2. the view-only token is swapped, wherever the dashboard put it (path, query, JSON body,
 *    Authorization), for a nexon/gian token of the viewer's own Zucks_users row. That token is
 *    made and kept on the server and never sent to the browser;
 * 3. the answer comes back as it is; a text answer that happens to contain the backend token
 *    gets it replaced, so the browser can never hold a token that writes.
 *
 * The browser's view-only token is useless anywhere else: nexon and gian only accept HS256
 * tokens, and gian-new's other routes check a different `typ` and audience.
 */
export class ViewerGateway {
  private readonly backendTokens = new Map<string, { token: string; expiresAt: number }>();

  constructor(
    private readonly policy: ViewerAccessPolicy,
    private readonly tokens: BackendTokens,
    private readonly config: GatewayConfig,
    private readonly logger: Logger,
    private readonly fetchImpl: typeof fetch = fetch,
    /** logs the meaningful reads (exports, a lead opened …); left out in tests that don't care */
    private readonly activity: ViewerActivity | null = null,
  ) {}

  /**
   * `rest` is everything after /viewer/proxy, e.g. "/core/eazotel/getuser/<token>?a=1".
   * `viewerToken` is the token this request was authenticated with.
   */
  async forward(req: Request, res: Response, account: ViewerAccount, viewerToken: string, rest: string): Promise<void> {
    const match = /^\/([a-z]+)(\/[^?]*)?(\?.*)?$/.exec(rest);
    const service = match?.[1] ?? "";
    const rawPath = match?.[2] ?? "/";
    const query = match?.[3] ?? "";
    if (!ViewerAccessPolicy.isService(service)) throw new ViewOnlyError();

    const path = ViewerAccessPolicy.clean(rawPath);
    const queryValues = Object.fromEntries(new URLSearchParams(query.slice(1)));
    const properties = ViewerAccessPolicy.propertiesIn(queryValues, req.method === "POST" ? req.body : undefined);
    const decision = this.policy.decide(service, req.method, path, account.access, properties);
    if (!decision.allowed && (decision.reason === "area" || decision.reason === "property")) {
      this.logger.info({ viewer: account.loginId, service, path: ViewerAccessPolicy.key(path) ?? path, reason: decision.reason }, "view-only request outside its access");
      throw new ViewerNoAccessError();
    }
    if (!decision.allowed) {
      this.logger.info({ viewer: account.loginId, method: req.method, service, path: ViewerAccessPolicy.key(path) ?? path, reason: decision.reason }, "view-only request refused");
      throw new ViewOnlyError();
    }
    if (req.method === "POST" && !req.is("application/json") && req.get("content-length") && req.get("content-length") !== "0") {
      // reads that use POST send JSON; anything else (uploads, forms) is a change
      throw new ViewOnlyError();
    }

    const backendToken = await this.backendTokenFor(account.email);
    const swap = (text: string) => text.split(viewerToken).join(backendToken);
    const search = new URLSearchParams(query.slice(1));
    search.delete(VIEWER_TOKEN_PARAM);
    const searchText = search.toString();
    const target = `${this.config.upstreams[service].replace(/\/+$/, "")}${swap(path)}${searchText ? `?${swap(searchText)}` : ""}`;

    const headers: Record<string, string> = { authorization: `Bearer ${backendToken}` };
    for (const name of FORWARDED_REQUEST_HEADERS) {
      const value = req.get(name);
      if (value) headers[name] = value;
    }
    const body = req.method === "POST" ? swap(JSON.stringify(req.body ?? {})) : undefined;
    if (body !== undefined) headers["content-type"] = "application/json";

    let upstream: globalThis.Response;
    try {
      upstream = await this.fetchImpl(target, {
        method: req.method,
        headers,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (error) {
      this.logger.warn({ viewer: account.loginId, service, path: ViewerAccessPolicy.key(path) ?? path, err: error }, "view-only upstream failed");
      throw new ViewerUpstreamError();
    }

    res.status(upstream.status);
    if (upstream.ok && this.activity) {
      const event = ViewerActivity.fromRead(service, req.method, ViewerAccessPolicy.key(path) ?? "", queryValues);
      if (event) void this.activity.track(account, [event], req.ip);
    }
    for (const name of FORWARDED_RESPONSE_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    const location = upstream.headers.get("location");
    if (location) res.setHeader("location", location.split(backendToken).join(viewerToken));

    const type = upstream.headers.get("content-type") ?? "";
    const length = Number(upstream.headers.get("content-length") ?? "0");
    if (req.method === "HEAD" || !upstream.body) {
      res.end();
      return;
    }
    if (TEXT_TYPES.test(type) && length <= MAX_TEXT_BYTES) {
      const text = await upstream.text();
      res.send(text.includes(backendToken) ? text.split(backendToken).join(viewerToken) : text);
      return;
    }
    // audio, images, files: passed through as they come
    Readable.fromWeb(upstream.body as unknown as WebReadableStream).pipe(res);
  }

  /**
   * Can nexon see this login? Asks /user/user-details (nexon reads Zucks_users the same way for
   * every page) with the viewer's backend token. False when nexon answers "no such user" or the
   * row isn't a viewer: gian-new and nexon are then on different databases.
   */
  async isVisible(email: string): Promise<boolean> {
    let res: globalThis.Response;
    try {
      res = await this.fetchImpl(`${this.config.upstreams.core.replace(/\/+$/, "")}/user/user-details`, {
        headers: { authorization: `Bearer ${await this.backendTokenFor(email)}`, accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(Math.min(this.config.timeoutMs, 20_000)),
      });
    } catch (error) {
      this.logger.warn({ err: error }, "view-only sign-in: nexon did not answer");
      throw new ViewerUpstreamError();
    }
    if (res.status >= 500) throw new ViewerUpstreamError();
    const body = (await res.json().catch(() => null)) as { Status?: unknown; User?: { role?: unknown } } | null;
    return body?.Status === true && body.User?.role === "viewer";
  }

  /** A nexon/gian token for the viewer's Zucks_users email, made on the server and reused for a while. */
  private async backendTokenFor(email: string): Promise<string> {
    const cached = this.backendTokens.get(email);
    if (cached && cached.expiresAt - TOKEN_REFRESH_MARGIN_MS > Date.now()) return cached.token;
    const issued = await this.tokens.issue(email);
    if (this.backendTokens.size > 1000) this.backendTokens.clear();
    this.backendTokens.set(email, { token: issued.token, expiresAt: issued.expiresAt.getTime() });
    return issued.token;
  }
}
