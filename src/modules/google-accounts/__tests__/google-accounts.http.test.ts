import assert from "node:assert/strict";
import { DevLogMailer } from "../../../integrations/mail/mailer.js";
import type { AddressInfo } from "node:net";
import { after, beforeEach, describe, it } from "node:test";

import { pino } from "pino";

import { App } from "../../../app.js";
import type { GoogleAccountProbe } from "../../../integrations/google-accounts/google-account-probe.client.js";
import { GianTokenCipher } from "../../../integrations/gian/gian-token-cipher.js";
import { EventBus } from "../../../shared/events/event-bus.js";
import { AuthModule } from "../../auth/index.js";
import {
  FakeGoogle,
  InMemoryCredentials,
  InMemoryRefreshTokens,
  InMemoryUsers,
  testConfig,
} from "../../auth/__tests__/fakes.js";
import { LegacyTokenService } from "../../auth/services/legacy-token.service.js";
import { GoogleAccountsModule } from "../google-accounts.module.js";
import type { GoogleProductKit } from "../services/google-accounts.service.js";
import type { ConnectSession, DriveRecord, GoogleAccountsStore } from "../types/google-accounts.types.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();
const KEY = "ab".repeat(32);

class FakeStore implements GoogleAccountsStore {
  sessions = new Map<string, ConnectSession>();
  gmail = new Map<string, { email: string; sealed: string }>();
  drives = new Map<string, DriveRecord>();
  async startConnect(session: ConnectSession) {
    const state = `state-${this.sessions.size + 1}-${session.product}`;
    this.sessions.set(state, session);
    return state;
  }
  async takeConnect(state: string) {
    const s = this.sessions.get(state) ?? null;
    this.sessions.delete(state);
    return s;
  }
  async saveGmail(ndid: string, hid: string, email: string, sealed: string) {
    this.gmail.set(`${ndid}/${hid}`, { email, sealed });
  }
  async drive(ndid: string) {
    return this.drives.get(ndid) ?? null;
  }
  async saveDrive(ndid: string, email: string | null, sealedToken: string) {
    this.drives.set(ndid, { connected: true, email, connectedAt: new Date(), lastError: null, sealedToken });
  }
  async clearDrive(ndid: string) {
    const before = this.drives.get(ndid);
    this.drives.set(ndid, { connected: false, email: null, connectedAt: null, lastError: null, sealedToken: null });
    return before?.sealedToken ?? null;
  }
}

const kit = (cipher: GianTokenCipher, revoked: string[]): GoogleProductKit => ({
  cipher,
  oauth: {
    consentUrl: (state) => `https://accounts.google.test/?state=${state}`,
    exchange: async (code) => {
      if (code === "bad") throw new Error("bad code");
      return { refreshToken: `refresh-${code}`, googleAccountId: "1", email: "who@lake.test" };
    },
    accessToken: async (token) => `access-${token}`,
    revoke: async (token) => {
      revoked.push(token);
      return true;
    },
  },
});

describe("/api/v1/gmail and /api/v1/google-drive (connecting Google)", () => {
  const config = testConfig();
  const logger = pino({ level: "silent" });
  const users = new InMemoryUsers();
  const legacy = new LegacyTokenService(config.auth);
  const auth = new AuthModule({
    config: config.auth,
    logger,
    events: new EventBus(logger),
    users,
    mailer: new DevLogMailer(logger),
    overrides: {
      credentials: new InMemoryCredentials(),
      refreshTokens: new InMemoryRefreshTokens(),
      google: new FakeGoogle(),
    },
  });
  users.add({ email: "owner@lake.test", ndid: "lake" });
  users.add({ email: "owner@rival.test", ndid: "rival" });
  users.add({
    email: "desk@lake.test",
    ndid: "lake",
    isAdmin: false,
    locations: [{ hid: "11111111", scopes: ["frontDesk"] }],
  });

  const gmailCipher = GianTokenCipher.gmail(KEY) as GianTokenCipher;
  const driveCipher = GianTokenCipher.secretBox(KEY) as GianTokenCipher;
  let store: FakeStore;
  let revoked: string[];
  let probeFails: boolean;
  let server: ReturnType<App["express"]["listen"]>;
  let base = "";

  const probe: GoogleAccountProbe = {
    gmailAddress: async () => {
      if (probeFails) throw new Error("403");
      return "frontdesk@lake.test";
    },
    driveEmail: async () => {
      if (probeFails) throw new Error("403");
      return "drive@lake.test";
    },
  };

  const listen = async (configured: boolean) => {
    const module = new GoogleAccountsModule({
      config: { GOOGLE_ACCOUNTS_DASHBOARD_URL: "https://dashboard.example" } as never,
      logger,
      auth: auth.authenticate,
      properties: async (ndid) => ({ lake: ["11111111"], rival: ["22222222"] })[ndid] ?? [],
      publicUrl: "http://api.test",
      corsOrigins: config.app.CORS_ORIGINS,
      overrides: {
        store,
        probe,
        gmail: configured ? kit(gmailCipher, revoked) : null,
        drive: configured ? kit(driveCipher, revoked) : null,
      },
    });
    server = new App({ config: config.app, logger, modules: [auth, module] }).express.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  };
  const stop = () => new Promise((resolve) => server.close(resolve));
  const call = async (
    method: string,
    path: string,
    email: string | null = "owner@lake.test",
    body?: unknown,
    headers = {},
  ) =>
    fetch(`${base}${path}`, {
      method,
      redirect: "manual",
      headers: {
        ...(email ? { authorization: `Bearer ${await legacy.sign(email)}` } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
        connection: "close",
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  const code = async (res: Response) => [res.status, (await json(res)).error?.code];
  const stateOf = (url: string) => new URL(url).searchParams.get("state") as string;

  beforeEach(async () => {
    if (server?.listening) await stop();
    store = new FakeStore();
    revoked = [];
    probeFails = false;
    await listen(true);
  });
  after(stop);

  it("gian's sealed formats: each opens what the other wrote", () => {
    const gmail = gmailCipher.seal("1//token");
    assert.match(gmail, /^[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
    assert.equal(gmailCipher.open(gmail), "1//token");
    const drive = driveCipher.seal("1//token");
    assert.match(drive, /^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
    assert.equal(driveCipher.open(drive), "1//token");
    assert.throws(() => driveCipher.open(gmail));
    assert.equal(GianTokenCipher.gmail("too-short"), null);
  });

  it("Gmail: the owner connects a property and comes back to its Gmail page", async () => {
    const res = await call(
      "POST",
      "/gmail/connect",
      "owner@lake.test",
      { hid: "11111111" },
      { origin: "http://dashboard.test" },
    );
    assert.equal(res.status, 200);
    const state = stateOf((await json(res)).data.url);
    const back = await call("GET", `/gmail/oauth/callback?code=good&state=${state}`, null);
    assert.equal(back.status, 302);
    assert.equal(
      back.headers.get("location"),
      "http://dashboard.test/dashboard/client/11111111/integration/gmail?gmail=connected",
    );
    const saved = store.gmail.get("lake/11111111");
    assert.equal(saved?.email, "frontdesk@lake.test");
    assert.equal(gmailCipher.open(saved?.sealed as string), "refresh-good");
    // the state works once
    const again = await call("GET", `/gmail/oauth/callback?code=good&state=${state}`, null);
    assert.equal(again.headers.get("location"), "https://dashboard.example/?gmail=error");
  });

  it("Gmail: cancelled, refused access, and a Google failure each say so; nothing is saved", async () => {
    const start = async () =>
      stateOf((await json(await call("POST", "/gmail/connect", "owner@lake.test", { hid: "11111111" }))).data.url);
    const page = "https://dashboard.example/dashboard/client/11111111/integration/gmail?gmail=";
    let res = await call("GET", `/gmail/oauth/callback?error=access_denied&state=${await start()}`, null);
    assert.equal(res.headers.get("location"), `${page}cancelled`);
    probeFails = true;
    res = await call("GET", `/gmail/oauth/callback?code=good&state=${await start()}`, null);
    assert.equal(res.headers.get("location"), `${page}error`);
    probeFails = false;
    res = await call("GET", `/gmail/oauth/callback?code=bad&state=${await start()}`, null);
    assert.equal(res.headers.get("location"), `${page}error`);
    assert.equal(store.gmail.size, 0);
  });

  it("Gmail: owners only, their own properties only", async () => {
    assert.equal((await call("POST", "/gmail/connect", null, { hid: "11111111" })).status, 401);
    assert.deepEqual(await code(await call("POST", "/gmail/connect", "desk@lake.test", { hid: "11111111" })), [
      403,
      "INTEGRATIONS_OWNER_ONLY",
    ]);
    assert.deepEqual(await code(await call("POST", "/gmail/connect", "owner@lake.test", { hid: "22222222" })), [
      404,
      "INTEGRATION_PROPERTY_NOT_FOUND",
    ]);
    assert.equal(store.sessions.size, 0);
  });

  it("Drive: connect in a popup that reports to the dashboard; status and disconnect", async () => {
    let status = (await json(await call("GET", "/google-drive/status"))).data;
    assert.deepEqual(status, {
      configured: true,
      publicAccess: true,
      connected: false,
      email: null,
      connectedAt: null,
      reconnectRequired: false,
    });
    const res = await call("POST", "/google-drive/connect", "desk@lake.test", undefined, {
      origin: "http://dashboard.test",
    });
    const state = stateOf((await json(res)).data.authUrl);
    // a Gmail state can't finish a Drive sign-in
    const gmailState = stateOf(
      (await json(await call("POST", "/gmail/connect", "owner@lake.test", { hid: "11111111" }))).data.url,
    );
    const wrong = await call("GET", `/google-drive/oauth/callback?code=good&state=${gmailState}`, null);
    assert.equal(wrong.status, 400);

    const page = await call("GET", `/google-drive/oauth/callback?code=good&state=${state}`, null);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /"type":"google-drive-oauth","status":"connected"/);
    assert.match(html, /"http:\/\/dashboard\.test"/);
    assert.match(page.headers.get("content-security-policy") ?? "", /script-src 'nonce-/);
    assert.equal(driveCipher.open(store.drives.get("lake")?.sealedToken as string), "refresh-good");

    status = (await json(await call("GET", "/google-drive/status"))).data;
    assert.equal(status.connected, true);
    assert.equal(status.email, "drive@lake.test");
    // another client sees nothing of it
    assert.equal((await json(await call("GET", "/google-drive/status", "owner@rival.test"))).data.connected, false);

    assert.equal((await call("DELETE", "/google-drive/connection")).status, 200);
    assert.deepEqual(revoked, ["refresh-good"]);
    assert.equal((await json(await call("GET", "/google-drive/status"))).data.connected, false);
  });

  it("Drive: Drive access not granted is refused and nothing is saved", async () => {
    const state = stateOf((await json(await call("POST", "/google-drive/connect"))).data.authUrl);
    probeFails = true;
    const page = await call("GET", `/google-drive/oauth/callback?code=good&state=${state}`, null);
    assert.equal(page.status, 400);
    assert.match(await page.text(), /Read access to Google Drive was not granted/);
    assert.equal(store.drives.size, 0);
  });

  it("not set up: 503 with its own code", async () => {
    await stop();
    await listen(false);
    assert.deepEqual(await code(await call("POST", "/gmail/connect", "owner@lake.test", { hid: "11111111" })), [
      503,
      "GMAIL_NOT_CONFIGURED",
    ]);
    assert.deepEqual(await code(await call("POST", "/google-drive/connect")), [503, "GOOGLE_DRIVE_NOT_CONFIGURED"]);
    assert.equal((await json(await call("GET", "/google-drive/status"))).data.configured, false);
  });
});
