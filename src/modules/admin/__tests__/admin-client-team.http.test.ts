import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";

import { pino } from "pino";

import { App } from "../../../app.js";
import { appConfig } from "../../../config/app.config.js";
import { Env } from "../../../config/env.js";
import { EventBus } from "../../../shared/events/event-bus.js";
import { authConfig } from "../../auth/index.js";
import { FakeGoogle, InMemoryRefreshTokens, InMemoryUsers } from "../../auth/__tests__/fakes.js";
import { TestServiceControl } from "../../client-services/__tests__/fakes.js";
import { InMemorySubscriptions } from "../../subscriptions/__tests__/fakes.js";
import { InMemoryProfiles } from "../../profiles/__tests__/fakes.js";
import { TestBillingPort } from "../../billing/__tests__/fakes.js";
import { TestReminders } from "../../renewal-reminders/__tests__/fakes.js";
import { TestAiCredits } from "../../ai-credits/__tests__/fakes.js";
import { AdminModule } from "../admin.module.js";
import { TeamModule } from "../../team/index.js";
import { InMemoryActivity, InMemoryWelcomeEmails } from "../../team/__tests__/fakes.js";
import { adminConfig } from "../config/admin.config.js";
import type { AdminRecord } from "../types/admin.types.js";
import { InMemoryHotelNotifications } from "../../hotel-notifications/__tests__/fakes.js";
import { MemoryReportSettings, SourceAlertsDefaults } from "../../hotel-notifications/index.js";
import { TestMetaPages } from "../../meta-pages/__tests__/fakes.js";
import { InMemoryClientArchive, InMemoryClientTrash } from "../../client-archive/__tests__/fakes.js";
import { FakeClientAccounts, FakeMailbox, InMemoryAdmins, InMemoryAuditLog, InMemoryChallenges } from "./fakes.js";

// The real App and AdminModule over HTTP, with in-memory admins, profiles and hotel accounts.

const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
  type: "pkcs8",
  format: "pem",
});

// fetch types json() as unknown; these tests inspect arbitrary response bodies
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();
const CLIENTS = "/api/v1/admin/clients";
const AUDIT = "/api/v1/admin/audit-log";
const DELETIONS = "/api/v1/admin/client-deletions";

describe("admin client team", () => {
  let base: string;
  let close: () => void;
  let boss: AdminRecord;
  let staff: AdminRecord;
  const tokens = new Map<string, string>();
  const admins = new InMemoryAdmins();
  const profiles = new InMemoryProfiles();
  const users = new InMemoryUsers();
  const auditLog = new InMemoryAuditLog();
  const clientAccounts = new FakeClientAccounts();
  const subscriptions = new InMemorySubscriptions();
  const clientArchive = new InMemoryClientArchive();
  const clientTrash = new InMemoryClientTrash();
  const hotelNotifications = new InMemoryHotelNotifications();
  let reportSettings = new MemoryReportSettings();
  const { store: clientServices, mailbox: digests, control: serviceControl } = TestServiceControl.create(subscriptions);
  const mailbox = new FakeMailbox();
  const welcomeEmails = new InMemoryWelcomeEmails();
  const activity = new InMemoryActivity();
  let queue: TeamModule["welcomeQueue"];

  const call = (method: string, path: string, who: AdminRecord, body?: unknown) =>
    fetch(base + path, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${tokens.get(who.id)}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const signIn = async (admin: AdminRecord) => {
    const post = (path: string, body: unknown) =>
      fetch(`${base}/api/v1/admin/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const started = await post("/google", { idToken: `google:${admin.email}:sub-${admin.email}` });
    const { challengeId } = (await json(started)).data;
    const res = await post("/otp/verify", { challengeId, code: mailbox.lastCode });
    tokens.set(admin.id, (await json(res)).data.accessToken);
  };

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
    const team = new TeamModule({
      config: { TEAM_DASHBOARD_URL: "https://dashboard.eazotel.com", TEAM_WELCOME_EMAIL_SENDER: "gian-new", TEAM_WELCOME_EMAIL_GAP_MS: 1, TEAM_ACTIVITY_RETENTION_DAYS: 400 },
      logger,
      mailer: mailbox,
      auth: { require: () => (_req: unknown, _res: unknown, next: () => void) => next() } as never,
      users,
      hotels: async (ndid) => {
        const p = await profiles.findByNdid(ndid);
        return p ? { hotelName: p.hotelName, properties: p.properties.map((x) => ({ hid: x.hid, name: x.name })) } : null;
      },
      overrides: { welcomeEmails, activity },
    });
    queue = team.welcomeQueue;
    const admin = new AdminModule({
      config: config.admin,
      authConfig: config.auth,
      logger,
      events: new EventBus(logger),
      mailer: mailbox,
      profiles,
      users,
      serviceControl,
      subscriptions,
      clientAccounts,
      clientArchive,
      clientTrash,
      hotelNotifications,
      reportSettings: { list: (...a) => reportSettings.list(...a), save: (...a) => reportSettings.save(...a) },
      billing: TestBillingPort.create().port,
      metaPages: TestMetaPages.create().port,
      reminders: TestReminders.create(subscriptions, mailbox).port,
      aiCredits: TestAiCredits.create().port,
      team: team.port,
      overrides: {
        admins,
        challenges: new InMemoryChallenges(),
        auditLog,
        refreshTokens: new InMemoryRefreshTokens(),
        google: new FakeGoogle(),
        testAccountsCacheMs: 0,
      },
    });
    const server = new App({ config: config.app, logger, modules: [admin] }).express.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();

    boss = admins.add({ email: "boss@eazotel.com", role: "super_admin" });
    staff = admins.add({ email: "staff@eazotel.com" });
    await signIn(boss);
    await signIn(staff);
  });
  after(() => close());
  beforeEach(async () => {
    profiles.rows.clear();
    users.records.clear();
    auditLog.rows.length = 0;
    profiles.add("aaa", "Amaltas Resort", [{ hid: "11111111" }, { hid: "22222222" }]);
    profiles.add("bbb", "Midori Hotel", [{ hid: "33333333" }]);
    profiles.add("ccc", "Corbett The Grand", [{ hid: "44444444" }]);
    users.add({ email: "owner@amaltas.test", ndid: "aaa", displayName: "Amaltas Owner" });
    await admins.update(staff.id, { assignedProperties: [{ ndid: "aaa", hid: "22222222" }], advancedPermissions: [] });
  });

  const row = (email: string, hid = "22222222") => ({
    name: "Riya Sharma",
    email,
    phone: "+91 98765 43210",
    password: "secret123",
    locations: [{ hid, areas: ["leads"] }],
  });

  it("lists the team with what this staff member can give", async () => {
    const { data } = await json(await call("GET", `${CLIENTS}/aaa/team`, staff));
    assert.deepEqual(
      data.properties.map((p: { hid: string }) => p.hid),
      ["22222222"],
    );
    assert.equal(data.members[0].isOwner, true);
    assert.ok(data.areas.length > 10);
  });

  it("adding needs clients.team; a bulk add checks every row, saves, emails and logs each", async () => {
    assert.equal((await call("POST", `${CLIENTS}/aaa/team`, staff, { rows: [row("a@x.test")] })).status, 403);
    await admins.update(staff.id, { advancedPermissions: ["clients.team"] });

    const bad = (await json(await call("POST", `${CLIENTS}/aaa/team`, staff, { rows: [row("a@x.test"), row("b@x.test", "11111111")] }))).data;
    assert.equal(bad.rejected, true);
    assert.deepEqual(bad.problems.map((p: { row: number; field: string }) => `${p.row}:${p.field}`), ["1:locations"]);

    const sentBefore = mailbox.sent.length;
    const ok = (await json(await call("POST", `${CLIENTS}/aaa/team`, staff, { rows: [row("a@x.test"), row("b@x.test")] }))).data;
    assert.equal(ok.created.length, 2);
    await queue.drain();
    assert.equal(mailbox.sent.length - sentBefore, 2);
    assert.equal(auditLog.rows.filter((r) => r.action === "client.team_member_added").length, 2);

    const feed = (await json(await call("GET", `${CLIENTS}/aaa/activity`, staff))).data;
    // console team changes come once, from the audit log
    assert.equal(feed.items.filter((i: { action: string }) => i.action === "client.team_member_added").length, 2);
    assert.equal(feed.items.filter((i: { action: string }) => i.action === "team.member_added").length, 0);
  });

  it("a client outside the staff member's properties is not found", async () => {
    assert.equal((await call("GET", `${CLIENTS}/bbb/team`, staff)).status, 404);
    assert.equal((await call("GET", `${CLIENTS}/bbb/activity`, staff)).status, 404);
  });
});
