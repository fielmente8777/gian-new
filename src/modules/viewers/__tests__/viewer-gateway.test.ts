import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import express from "express";

import { ErrorHandler } from "../../../shared/middlewares/error-handler.middleware.js";
import { silentLogger } from "../../team/__tests__/fakes.js";
import { ViewersController } from "../controllers/viewers.controller.js";
import { ViewerSessionEndedError } from "../errors/viewers.errors.js";
import { ViewerAccessPolicy } from "../services/viewer-access.policy.js";
import { ViewerGateway } from "../services/viewer-gateway.service.js";
import type { ViewerAccount } from "../types/viewers.types.js";

// What the stand-in backend received.
interface Seen {
  method: string;
  url: string;
  authorization: string | undefined;
  cookie: string | undefined;
  override: string | undefined;
  body: string;
}

const VIEWER_TOKEN = "viewer.token.abc";
const BACKEND_TOKEN = "backend.token.xyz";

const account: ViewerAccount = {
  id: "a1",
  ndid: "tenant-north",
  userId: "u1",
  loginId: "spectra.northwellness",
  email: "spectra.northwellness@view.invalid",
  name: "Spectra",
  passwordHash: "x",
  enabled: true,
  access: { hids: null, areas: null },
  tokenVersion: 0,
  createdAt: new Date(),
  createdBy: { kind: "staff", id: null, email: null, name: null },
  lastLoginAt: null,
  passwordChangedAt: new Date(),
};

const readBody = (req: IncomingMessage) =>
  new Promise<string>((resolve) => {
    let data = "";
    req.on("data", (chunk) => (data += chunk));
    req.on("end", () => resolve(data));
  });

describe("view-only gateway", () => {
  const seen: Seen[] = [];
  let upstream: Server;
  // what the stand-in nexon answers to /user/user-details
  let userDetails: unknown = { Status: true, User: { role: "viewer" } };
  let app: Server;
  let gatewayRef: ViewerGateway;
  let base = "";

  before(async () => {
    // the stand-in for nexon and gian (localhost only, nothing real is called)
    upstream = createServer(async (req, res) => {
      seen.push({
        method: req.method!,
        url: req.url!,
        authorization: req.headers.authorization,
        cookie: req.headers.cookie,
        override: req.headers["x-http-method-override"] as string | undefined,
        body: await readBody(req),
      });
      if (req.url === "/user/user-details") {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(userDetails));
        return;
      }
      if (req.url?.startsWith("/echo-token")) {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ link: `https://x/${BACKEND_TOKEN}` }));
        return;
      }
      if (req.url?.startsWith("/audio")) {
        res.setHeader("content-type", "audio/mpeg");
        res.end(Buffer.from([1, 2, 3, 4]));
        return;
      }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;

    const gateway = new ViewerGateway(
      new ViewerAccessPolicy(),
      { issue: async () => ({ token: BACKEND_TOKEN, expiresAt: new Date(Date.now() + 3_600_000) }) },
      { upstreams: { core: upstreamUrl, node: upstreamUrl, app: upstreamUrl }, timeoutMs: 5_000 },
      silentLogger,
    );
    gatewayRef = gateway;
    const sessions = {
      authenticate: async (token: string) => {
        if (token !== VIEWER_TOKEN) throw new ViewerSessionEndedError();
        return account;
      },
    };
    const controller = new ViewersController({} as never, sessions as never, gateway, {} as never);
    const server = express();
    server.use(express.json());
    server.use("/api/v1/viewer/proxy", controller.proxy);
    const errors = new ErrorHandler();
    server.use(errors.handle);
    app = server.listen(0, "127.0.0.1");
    await new Promise((resolve) => app.once("listening", resolve));
    base = `http://127.0.0.1:${(app.address() as AddressInfo).port}/api/v1/viewer/proxy`;
  });

  after(() => {
    upstream.close();
    app.close();
  });

  const call = (path: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, { ...init, headers: { authorization: `Bearer ${VIEWER_TOKEN}`, ...(init.headers ?? {}) } });

  it("forwards a read with the backend token in place of the view-only token", async () => {
    seen.length = 0;
    const res = await call(`/core/eazotel/getuser/${VIEWER_TOKEN}?id=${VIEWER_TOKEN}&hid=1`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
    assert.equal(seen[0]?.method, "GET");
    assert.equal(seen[0]?.url, `/eazotel/getuser/${BACKEND_TOKEN}?id=${BACKEND_TOKEN}&hid=1`);
    assert.equal(seen[0]?.authorization, `Bearer ${BACKEND_TOKEN}`);
  });

  it("never passes cookies or method overrides on", async () => {
    seen.length = 0;
    await call("/node/api/v1/leads/get", { headers: { cookie: "a=b", "x-http-method-override": "DELETE" } });
    assert.equal(seen[0]?.cookie, undefined);
    assert.equal(seen[0]?.override, undefined);
  });

  it("refuses a change without calling the backend", async () => {
    seen.length = 0;
    const res = await call("/node/api/v1/leads/123/update", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "Converted" }),
    });
    assert.equal(res.status, 403);
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, "VIEW_ONLY");
    assert.equal(seen.length, 0);
  });

  it("refuses a GET that changes data, however it is written", async () => {
    seen.length = 0;
    for (const path of ["/node/api/v1/call/import", "/node/API/V1/Call/Import/", "/node/api/v1/leads/..%2Fcall/import"]) {
      const res = await call(path);
      assert.equal(res.status, 403, path);
    }
    assert.equal(seen.length, 0);
  });

  it("forwards a POST read with the token swapped in the JSON body", async () => {
    seen.length = 0;
    const res = await call("/core/razorpay/v1/filtered/payments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: VIEWER_TOKEN, payid: "pay_1" }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(seen[0]!.body), { token: BACKEND_TOKEN, payid: "pay_1" });
  });

  it("refuses an upload even to a read path", async () => {
    seen.length = 0;
    const form = new FormData();
    form.append("file", new Blob(["x"]), "a.csv");
    const res = await call("/node/api/v1/reports/parts", { method: "POST", body: form });
    assert.equal(res.status, 403);
    assert.equal(seen.length, 0);
  });

  it("never hands the backend token to the browser", async () => {
    const res = await call("/node/echo-token");
    const text = await res.text();
    assert.ok(!text.includes(BACKEND_TOKEN));
    assert.ok(text.includes(VIEWER_TOKEN));
  });

  it("streams files (call recordings) through", async () => {
    const res = await fetch(`${base}/node/audio/1?viewer_token=${VIEWER_TOKEN}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "audio/mpeg");
    assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [1, 2, 3, 4]);
  });

  it("refuses a request without a valid view-only token", async () => {
    const res = await fetch(`${base}/node/api/v1/leads/get`, { headers: { authorization: "Bearer someone-else" } });
    assert.equal(res.status, 401);
  });

  it("tells whether nexon can see the login, with the backend token", async () => {
    seen.length = 0;
    userDetails = { Status: true, User: { role: "viewer" } };
    assert.equal(await gatewayRef.isVisible(account.email), true);
    assert.equal(seen[0]?.authorization, `Bearer ${BACKEND_TOKEN}`);
    userDetails = { Status: false, Message: "No User exist with this email id" };
    assert.equal(await gatewayRef.isVisible(account.email), false);
    // a row that isn't a viewer any more (changed elsewhere) is not good enough either
    userDetails = { Status: true, User: { role: "admin" } };
    assert.equal(await gatewayRef.isVisible(account.email), false);
  });

  it("refuses an area or property outside the login's access, without calling the backend", async () => {
    seen.length = 0;
    account.access = { hids: ["11111111"], areas: ["leads"] };
    try {
      const area = await call("/node/api/v1/call/getall?hid=11111111");
      assert.equal(area.status, 403);
      assert.equal(((await area.json()) as { error: { code: string } }).error.code, "VIEWER_NO_ACCESS");
      const property = await call("/node/api/v1/leads/get?hid=22222222");
      assert.equal(property.status, 403);
      assert.equal(seen.length, 0);
      const fine = await call("/node/api/v1/leads/get?hid=11111111");
      assert.equal(fine.status, 200);
    } finally {
      account.access = { hids: null, areas: null };
    }
  });

  it("refuses the other backends", async () => {
    const res = await call("/grm/api/getrequest");
    assert.equal(res.status, 403);
  });
});
