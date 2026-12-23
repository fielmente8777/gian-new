import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";

import { pino } from "pino";

import { App } from "../../../app.js";
import { appConfig } from "../../../config/app.config.js";
import { Env } from "../../../config/env.js";
import { EventBus } from "../../../shared/events/event-bus.js";
import { TestAiCredits } from "../../ai-credits/__tests__/fakes.js";
import type { RequestHandler } from "express";

import { AuthContext, authConfig, type AuthenticateMiddleware } from "../../auth/index.js";
import type { UserRecord } from "../../users/index.js";
import { FakeGoogle, InMemoryRefreshTokens, InMemoryUsers } from "../../auth/__tests__/fakes.js";
import { TestBillingPort } from "../../billing/__tests__/fakes.js";
import { InMemoryClientArchive, InMemoryClientTrash } from "../../client-archive/__tests__/fakes.js";
import { TestServiceControl } from "../../client-services/__tests__/fakes.js";
import { InMemoryHotelNotifications } from "../../hotel-notifications/__tests__/fakes.js";
import { TestMetaPages } from "../../meta-pages/__tests__/fakes.js";
import { InMemoryProfiles } from "../../profiles/__tests__/fakes.js";
import { InMemorySubscriptions } from "../../subscriptions/__tests__/fakes.js";
import { TestReminders } from "../../renewal-reminders/__tests__/fakes.js";
import { AdminModule } from "../admin.module.js";
import { adminConfig } from "../config/admin.config.js";
import type { AdminRecord } from "../types/admin.types.js";
import {
  FakeClientAccounts,
  FakeMailbox,
  InMemoryAdmins,
  InMemoryAuditLog,
  InMemoryChallenges,
  InMemoryWhatsappWallets,
} from "./fakes.js";

// The real App and AdminModule over HTTP, with gian's WhatsApp wallets in memory.

const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
  type: "pkcs8",
  format: "pem",
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();
const WA = "/api/v1/admin/whatsapp-wallet";
const key = (n: number) => `wallet-key-${n}-0000`;

/**
 * Stands in for the hotel dashboard sign-in: the test says who is signed in (x-test-email) and
 * whether it is a staff sign-in (x-test-staff: 1), as gian-new's real middleware would.
 */
const hotelAuth = {
  require: (): RequestHandler => (req, _res, next) => {
    const email = req.get("x-test-email") ?? "";
    const user: UserRecord = {
      id: "u1", ndid: "eazotel", email, displayName: null, userName: null, phone: null, role: "owner",
      isAdmin: true, isActive: true, googleId: "g1", scopes: [], locations: [], onboarding: false, createdAt: null,
    };
    req.auth = AuthContext.fromUser(user, "legacy", null, { staff: req.get("x-test-staff") === "1" });
    next();
  },
} as unknown as AuthenticateMiddleware;

describe("admin WhatsApp balance", () => {
  let base: string;
  let close: () => void;
  let boss: AdminRecord;
  let viewer: AdminRecord;
  let accounts: AdminRecord;
  const tokens = new Map<string, string>();
  const admins = new InMemoryAdmins();
  const profiles = new InMemoryProfiles();
  const auditLog = new InMemoryAuditLog();
  const subscriptions = new InMemorySubscriptions();
  const mailbox = new FakeMailbox();
  const wallets = new InMemoryWhatsappWallets();
  let corbett: string;
  let corbettSecond: string;
  let midori: string;

  const call = (method: string, path: string, who: AdminRecord, body?: unknown) =>
    fetch(base + path, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${tokens.get(who.id)}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const signIn = async (who: AdminRecord) => {
    const post = (path: string, body: unknown) =>
      fetch(`${base}/api/v1/admin/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const started = await post("/google", { idToken: `google:${who.email}:sub-${who.email}` });
    const { challengeId } = (await json(started)).data;
    const res = await post("/otp/verify", { challengeId, code: mailbox.lastCode });
    tokens.set(who.id, (await json(res)).data.accessToken);
  };
  const add = (accountId: string, amount: number, n: number, direction = "add") => ({
    accountId,
    direction,
    amount,
    reason: "Topped up on request",
    idempotencyKey: key(n),
  });

  before(async () => {
    const env = {
      NODE_ENV: "test",
      RATE_LIMIT_MAX: "0",
      AUTH_JWT_PRIVATE_KEY: Buffer.from(String(privateKey)).toString("base64"),
      AUTH_JWT_KEY_ID: "test-1",
      AUTH_COOKIE_SECURE: "false",
      AUTH_BCRYPT_ROUNDS: "10",
      AUTH_LOGIN_MAX_ATTEMPTS: "1000",
    };
    const config = Env.validate({ app: appConfig, auth: authConfig, admin: adminConfig }, env);
    const logger = pino({ level: "silent" });
    const admin = new AdminModule({
      config: config.admin,
      authConfig: config.auth,
      logger,
      events: new EventBus(logger),
      mailer: mailbox,
      profiles,
      users: new InMemoryUsers(),
      serviceControl: TestServiceControl.create(subscriptions).control,
      subscriptions,
      clientAccounts: new FakeClientAccounts(),
      clientArchive: new InMemoryClientArchive(),
      clientTrash: new InMemoryClientTrash(),
      hotelNotifications: new InMemoryHotelNotifications(),
      billing: TestBillingPort.create().port,
      metaPages: TestMetaPages.create().port,
      reminders: TestReminders.create(subscriptions, mailbox).port,
      aiCredits: TestAiCredits.create().port,
      hotelAuth,
      overrides: {
        admins,
        challenges: new InMemoryChallenges(),
        auditLog,
        refreshTokens: new InMemoryRefreshTokens(),
        google: new FakeGoogle(),
        whatsappWallet: wallets,
      },
    });
    const server = new App({ config: config.app, logger, modules: [admin] }).express.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();

    boss = admins.add({ email: "tech@eazotel.com", role: "tech" });
    viewer = admins.add({ email: "viewer@eazotel.com", assignedProperties: [{ ndid: "corbett", hid: "26723586" }] });
    accounts = admins.add({ email: "accounts@eazotel.com", role: "accounts", advancedPermissions: ["whatsapp.wallet"] });
    for (const who of [boss, viewer, accounts]) await signIn(who);
  });
  after(() => close());
  beforeEach(() => {
    profiles.rows.clear();
    auditLog.rows.length = 0;
    wallets.rows.clear();
    wallets.changes.length = 0;
    profiles.add("corbett", "Corbett The Grand", [{ hid: "26723586" }, { hid: "26723587" }]);
    profiles.add("midori", "Midori", [{ hid: "96210201" }]);
    corbett = wallets.seed("corbett", "26723586", 150).accountId;
    corbettSecond = wallets.seed("corbett", "26723587", 994.25).accountId;
    midori = wallets.seed("midori", "96210201", 1000).accountId;
  });

  it("lists every number lowest balance first, and only the admin's own clients", async () => {
    const all = await json(await call("GET", `${WA}/accounts`, boss));
    assert.deepEqual(
      all.data.items.map((a: { accountId: string }) => a.accountId),
      [corbett, corbettSecond, midori],
    );
    assert.equal(all.data.items[0].low, true);
    assert.equal(all.data.items[0].hotelName, "Corbett The Grand");

    const own = await json(await call("GET", `${WA}/accounts`, viewer));
    assert.deepEqual(new Set(own.data.items.map((a: { ndid: string }) => a.ndid)), new Set(["corbett"]));
    assert.equal((await call("GET", `${WA}/clients/midori`, viewer)).status, 404);
  });

  it("adding needs whatsapp.wallet; tech and accounts may, a base admin may not", async () => {
    const denied = await call("POST", `${WA}/clients/corbett/adjust`, viewer, add(corbett, 500, 1));
    assert.equal(denied.status, 403);
    assert.equal((await json(denied)).error.code, "PERMISSION_DENIED");

    const res = await json(await call("POST", `${WA}/clients/corbett/adjust`, accounts, add(corbett, 500, 2)));
    assert.equal(res.data.adjustment.balanceBefore, 150);
    assert.equal(res.data.adjustment.balanceAfter, 650);
    assert.equal(res.data.adjustment.via, "console");
    assert.equal(res.data.adjustment.by.email, "accounts@eazotel.com");
    assert.equal(res.data.account.wallet.balance, 650);
    assert.equal(res.data.replayed, false);

    assert.equal((await call("POST", `${WA}/clients/corbett/adjust`, boss, add(corbett, 50, 3))).status, 200);
    assert.equal(wallets.rows.get(corbett)!.wallet.balance, 700);
  });

  it("the same request key changes the balance once; a different change with it is refused", async () => {
    const first = await json(await call("POST", `${WA}/clients/corbett/adjust`, boss, add(corbett, 100, 4)));
    const again = await json(await call("POST", `${WA}/clients/corbett/adjust`, boss, add(corbett, 100, 4)));
    assert.equal(again.data.replayed, true);
    assert.equal(again.data.adjustment.id, first.data.adjustment.id);
    assert.equal(wallets.rows.get(corbett)!.wallet.balance, 250);
    assert.equal(auditLog.rows.filter((r) => r.action === "whatsapp.wallet_added").length, 1);

    const reused = await call("POST", `${WA}/clients/corbett/adjust`, boss, add(corbett, 999, 4));
    assert.equal(reused.status, 409);
    assert.equal((await json(reused)).error.code, "DUPLICATE_REQUEST");
  });

  it("taking never goes below zero; taking all of it works", async () => {
    const tooMuch = await call("POST", `${WA}/clients/corbett/adjust`, boss, add(corbett, 150.01, 5, "remove"));
    assert.equal(tooMuch.status, 422);
    assert.equal((await json(tooMuch)).error.code, "WHATSAPP_BALANCE_TOO_LOW");
    assert.equal(wallets.rows.get(corbett)!.wallet.balance, 150);

    const all = await json(await call("POST", `${WA}/clients/corbett/adjust`, boss, add(corbettSecond, 994.25, 6, "remove")));
    assert.equal(all.data.adjustment.balanceAfter, 0);
    const line = auditLog.rows.find((r) => r.action === "whatsapp.wallet_removed")!;
    assert.deepEqual(line.changes, { balance: { from: 994.25, to: 0 } });
    assert.equal(line.targetId, "corbett");
  });

  it("a number of another client, or of a client outside the admin's properties, is 'not found'", async () => {
    const other = await call("POST", `${WA}/clients/corbett/adjust`, boss, add(midori, 10, 7));
    assert.equal(other.status, 404);
    assert.equal((await json(other)).error.code, "WHATSAPP_ACCOUNT_NOT_FOUND");
    assert.equal(wallets.rows.get(midori)!.wallet.balance, 1000);

    const scoped = admins.add({
      email: "scoped@eazotel.com",
      advancedPermissions: ["whatsapp.wallet"],
      assignedProperties: [{ ndid: "corbett", hid: "26723586" }],
    });
    await signIn(scoped);
    const res = await call("POST", `${WA}/clients/midori/adjust`, scoped, add(midori, 10, 8));
    assert.equal(res.status, 404);
    assert.equal((await json(res)).error.code, "CLIENT_NOT_FOUND");
  });

  it("refuses bad amounts and a missing reason", async () => {
    for (const amount of [0, -5, 100_000.01, 10.005]) {
      const res = await call("POST", `${WA}/clients/corbett/adjust`, boss, add(corbett, amount, 9));
      assert.equal(res.status, 400, String(amount));
    }
    const noReason = await call("POST", `${WA}/clients/corbett/adjust`, boss, { ...add(corbett, 10, 10), reason: "" });
    assert.equal(noReason.status, 400);
  });

  it("a client's page shows its numbers and the history, newest first", async () => {
    await call("POST", `${WA}/clients/corbett/adjust`, boss, add(corbett, 100, 11));
    await call("POST", `${WA}/clients/corbett/adjust`, boss, add(corbett, 40, 12, "remove"));
    const view = await json(await call("GET", `${WA}/clients/corbett`, viewer));
    assert.equal(view.data.accounts.length, 2);
    assert.deepEqual(
      view.data.history.map((h: { amount: number }) => h.amount),
      [-40, 100],
    );
    assert.equal(view.data.history[0].by, "tech@eazotel.com");
  });

  it("from the hotel dashboard: only a staff sign-in of a console user with whatsapp.wallet", async () => {
    const dash = (email: string, staff: boolean, body?: unknown) =>
      fetch(`${base}/api/v1/admin/dashboard-switch/clients/corbett/whatsapp-wallet${body ? "/adjust" : ""}`, {
        method: body ? "POST" : "GET",
        headers: { "content-type": "application/json", "x-test-email": email, "x-test-staff": staff ? "1" : "0" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });

    // the hotel itself, a staff login without the permission, a staff login outside the console team
    assert.equal((await dash("owner@corbett.com", false)).status, 403);
    assert.equal((await json(await dash("viewer@eazotel.com", true))).error.code, "PERMISSION_DENIED");
    assert.equal((await json(await dash("stranger@eazotel.com", true))).error.code, "ADMIN_NOT_ALLOWED");

    const view = await json(await dash("accounts@eazotel.com", true));
    assert.equal(view.data.accounts.length, 2);

    const res = await json(await dash("accounts@eazotel.com", true, add(corbett, 250, 20)));
    assert.equal(res.data.adjustment.balanceAfter, 400);
    assert.equal(res.data.adjustment.via, "dashboard");
    const line = auditLog.rows.find((r) => r.action === "whatsapp.wallet_added")!;
    assert.equal(line.actorEmail, "accounts@eazotel.com");
    assert.equal((line.details as { via?: string }).via, "dashboard");
  });
});
