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

describe("admin clients", () => {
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

  describe("listing", () => {
    it("a super admin sees every client, pages by cursor and can search", async () => {
      const first = (await json(await call("GET", `${CLIENTS}?limit=2`, boss))).data;
      assert.deepEqual(
        first.items.map((c: { ndid: string }) => c.ndid),
        ["aaa", "bbb"],
      );
      const second = (await json(await call("GET", `${CLIENTS}?limit=2&after=${first.nextCursor}`, boss))).data;
      assert.deepEqual(
        second.items.map((c: { ndid: string }) => c.ndid),
        ["ccc"],
      );
      assert.equal(second.nextCursor, null);

      const found = (await json(await call("GET", `${CLIENTS}?search=midori`, boss))).data;
      assert.deepEqual(
        found.items.map((c: { hotelName: string }) => c.hotelName),
        ["Midori Hotel"],
      );
    });

    it("an admin sees only clients they hold, and only their own properties of it", async () => {
      const { data } = await json(await call("GET", CLIENTS, staff));
      assert.equal(data.items.length, 1);
      assert.deepEqual(
        data.items[0].properties.map((p: { hid: string }) => p.hid),
        ["22222222"],
      );
    });

    it("an admin with no properties sees nothing", async () => {
      await admins.update(staff.id, { assignedProperties: [] });
      assert.deepEqual((await json(await call("GET", CLIENTS, staff))).data.items, []);
    });
  });

  describe("viewing", () => {
    it("shows the profile, its properties and the account holder", async () => {
      const { data } = await json(await call("GET", `${CLIENTS}/aaa`, boss));
      assert.equal(data.hotelName, "Amaltas Resort");
      assert.equal(data.properties.length, 2);
      assert.deepEqual(data.owner, { email: "owner@amaltas.test", name: "Amaltas Owner", phone: null, isActive: true });
    });

    it("a client outside an admin's properties answers 404, the same as one that does not exist", async () => {
      for (const ndid of ["bbb", "nope"]) {
        const res = await call("GET", `${CLIENTS}/${ndid}`, staff);
        assert.equal(res.status, 404);
        assert.equal((await json(res)).error.code, "CLIENT_NOT_FOUND");
      }
    });
  });

  describe("opening a client's account", () => {
    const open = (ndid: string, who: AdminRecord) => call("POST", `${CLIENTS}/${ndid}/open-account`, who);

    it("needs the clients.open_account permission", async () => {
      const res = await open("aaa", staff);
      assert.equal(res.status, 403);
      assert.equal((await json(res)).error.code, "PERMISSION_DENIED");
      assert.deepEqual(clientAccounts.issued, []);
    });

    it("gives a token for the account holder, opens on a property they may see, and logs who opened it", async () => {
      await admins.update(staff.id, { advancedPermissions: ["clients.open_account"] });
      clientAccounts.issued.length = 0;
      const res = await open("aaa", staff);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const { data } = await json(res);
      assert.equal(data.token, "client-token-for:owner@amaltas.test");
      assert.equal(data.accountEmail, "owner@amaltas.test");
      assert.equal(data.hid, "22222222", "their assigned property, not the hotel's first one");

      const [entry] = auditLog.rows;
      assert.equal(entry?.action, "client.account_opened");
      assert.equal(entry?.actorEmail, "staff@eazotel.com");
      assert.equal(entry?.targetId, "aaa");
      assert.equal(entry?.targetEmail, "owner@amaltas.test");
    });

    it("never for a client outside their properties, even with the permission", async () => {
      await admins.update(staff.id, { advancedPermissions: ["clients.open_account"] });
      clientAccounts.issued.length = 0;
      const res = await open("bbb", staff);
      assert.equal(res.status, 404);
      assert.equal((await json(res)).error.code, "CLIENT_NOT_FOUND");
      assert.deepEqual(clientAccounts.issued, []);
    });

    it("refuses a client without an account or with a turned-off one", async () => {
      const none = await open("bbb", boss);
      assert.equal(none.status, 404);
      assert.equal((await json(none)).error.code, "CLIENT_ACCOUNT_NOT_FOUND");

      users.add({ email: "off@corbett.test", ndid: "ccc", isActive: false });
      const off = await open("ccc", boss);
      assert.equal(off.status, 409);
      assert.equal((await json(off)).error.code, "CLIENT_ACCOUNT_INACTIVE");
      assert.equal(auditLog.rows.length, 0);
    });
  });

  describe("services", () => {
    const SERVICES = (ndid: string) => `${CLIENTS}/${ndid}/services`;
    beforeEach(() => {
      clientServices.switches.clear();
      clientServices.held.clear();
      clientServices.alerts.length = 0;
      clientServices.chatbots.clear();
      digests.sent.length = 0;
      subscriptions.rows.clear();
    });

    it("everything is on until someone switches it off", async () => {
      const { data } = await json(await call("GET", SERVICES("aaa"), staff));
      assert.equal(data.switches.chatbot.enabled, true);
      assert.equal(data.chatbot, true);
      assert.equal(data.leads, true);
      assert.equal(data.heldLeads, 0);
    });

    it("switching needs subscriptions.manage; viewing does not", async () => {
      const res = await call("PUT", `${SERVICES("aaa")}/chatbot`, staff, { enabled: false });
      assert.equal(res.status, 403);
      assert.equal((await json(res)).error.code, "PERMISSION_DENIED");
      assert.equal((await clientServices.get("aaa")).chatbot.enabled, true);
    });

    it("chatbot off hides it on the website at once and is logged once; on gives it back", async () => {
      clientServices.chatbots.set("aaa", { active: true, paused: false });
      const { data } = await json(await call("PUT", `${SERVICES("aaa")}/chatbot`, boss, { enabled: false }));
      assert.equal(data.chatbot, false);
      assert.equal(data.switches.chatbot.changedBy, "boss@eazotel.com");
      assert.equal(clientServices.chatbots.get("aaa")?.paused, true);

      await call("PUT", `${SERVICES("aaa")}/chatbot`, boss, { enabled: false });
      const logged = auditLog.rows.filter((r) => r.action === "client.service_changed");
      assert.equal(logged.length, 1, "switching off what is already off is not logged again");
      assert.deepEqual(logged[0]?.changes, { chatbot: { from: "on", to: "off" } });

      await call("PUT", `${SERVICES("aaa")}/chatbot`, boss, { enabled: true });
      assert.equal(clientServices.chatbots.get("aaa")?.paused, false);
    });

    it("leads back on releases held leads and sends ONE catch-up email listing them", async () => {
      await call("PUT", `${SERVICES("aaa")}/leads`, boss, { enabled: false });
      clientServices.held.set("aaa", 3);
      for (const name of ["Asha", "Ravi", "Meera"]) clientServices.addAlert("aaa", name);
      assert.equal((await json(await call("GET", SERVICES("aaa"), boss))).data.heldLeads, 3);
      assert.equal(digests.sent.length, 0, "nothing is sent while leads are off");

      const { data } = await json(await call("PUT", `${SERVICES("aaa")}/leads`, boss, { enabled: true }));
      assert.equal(data.leads, true);
      assert.deepEqual(data.released, { leads: 3, contacts: 0 });
      assert.equal(data.emailed, 3);
      assert.equal(data.heldLeads, 0);
      assert.equal(digests.sent.length, 1);
      assert.equal(digests.sent[0]?.to, "aaa@hotel.test");
      assert.match(digests.sent[0]?.text ?? "", /Asha[\s\S]*Ravi[\s\S]*Meera/);
      assert.equal(auditLog.rows.at(-1)?.details?.emailedLeads, 3);
    });

    it("a paused subscription keeps everything off whatever the switches say", async () => {
      subscriptions.add("aaa", "Amaltas Resort", 20);
      await subscriptions.pause("aaa", "boss@eazotel.com", null, new Date());
      clientServices.addAlert("aaa", "Asha");
      const { data } = await json(await call("PUT", `${SERVICES("aaa")}/leads`, boss, { enabled: true }));
      assert.equal(data.subscriptionServing, false);
      assert.equal(data.leads, false);
      assert.equal(digests.sent.length, 0);
      assert.equal(data.heldLeads, 1);
    });

    it("an admin with subscriptions.manage still can't touch a client outside their properties", async () => {
      await admins.update(staff.id, { advancedPermissions: ["subscriptions.manage"] });
      assert.equal((await call("PUT", `${SERVICES("bbb")}/leads`, staff, { enabled: false })).status, 404);
      assert.equal((await call("PUT", `${SERVICES("aaa")}/leads`, staff, { enabled: false })).status, 200);
      assert.equal((await clientServices.get("bbb")).leads.enabled, true);
    });

    it("rejects an unknown service or a body without enabled", async () => {
      assert.equal((await call("PUT", `${SERVICES("aaa")}/booking`, boss, { enabled: false })).status, 400);
      assert.equal((await call("PUT", `${SERVICES("aaa")}/chatbot`, boss, {})).status, 400);
    });
  });

  describe("lead alerts", () => {
    const ALERTS = (ndid: string) => `${CLIENTS}/${ndid}/notifications`;
    const all = (over: Record<string, unknown> = {}) =>
      Object.fromEntries(
        ["webform", "eazbot", "whatsapp", "facebook", "google"].map((s) => [
          s,
          { email: true, emails: [], whatsapp: true, phones: [], ...((over[s] as object) ?? {}) },
        ]),
      );
    beforeEach(() => {
      hotelNotifications.saved.clear();
      clientServices.switches.clear();
      subscriptions.rows.clear();
    });

    it("shows every visible property, unsaved ones with gian's defaults (everything on)", async () => {
      const { data } = await json(await call("GET", ALERTS("aaa"), boss));
      assert.deepEqual(
        data.properties.map((p: { hid: string; saved: boolean }) => [p.hid, p.saved]),
        [
          ["11111111", false],
          ["22222222", false],
        ],
      );
      assert.deepEqual(data.properties[0].sources.webform, { email: true, emails: [], whatsapp: true, phones: [] });
      assert.equal(data.leadsDelivered, true);

      const mine = (await json(await call("GET", ALERTS("aaa"), staff))).data;
      assert.deepEqual(
        mine.properties.map((p: { hid: string }) => p.hid),
        ["22222222"],
        "an admin sees only their property",
      );
    });

    it("saves one property, cleans the addresses and logs each change", async () => {
      const res = await call("PUT", `${ALERTS("aaa")}/11111111`, boss, {
        sources: all({
          webform: { email: false, emails: [" Sales@Amaltas.test ", "sales@amaltas.test"] },
          google: { whatsapp: false, phones: ["+91 98765-43210", "9876543210"] },
        }),
      });
      assert.equal(res.status, 200);
      const saved = hotelNotifications.saved.get("aaa/11111111")!;
      assert.deepEqual(saved.webform, { email: false, emails: ["sales@amaltas.test"], whatsapp: true, phones: [] });
      assert.deepEqual(saved.google.phones, ["919876543210"], "digits with the country code, once");
      assert.equal(hotelNotifications.saved.has("aaa/22222222"), false, "the other property is untouched");

      const logged = auditLog.rows.filter((r) => r.action === "client.notifications_changed");
      assert.equal(logged.length, 1);
      assert.deepEqual(logged[0]?.changes, {
        "website form email": { from: "on", to: "off" },
        "website form extra emails": { from: null, to: "sales@amaltas.test" },
        "Google Ads WhatsApp": { from: "on", to: "off" },
        "Google Ads extra numbers": { from: null, to: "919876543210" },
      });
      assert.equal(logged[0]?.details?.hid, "11111111");

      await call("PUT", `${ALERTS("aaa")}/11111111`, boss, { sources: saved });
      assert.equal(
        auditLog.rows.filter((r) => r.action === "client.notifications_changed").length,
        1,
        "saving the same again is not logged",
      );
    });

    it("says no alert goes out while leads are switched off or the subscription is paused", async () => {
      await call("PUT", `${CLIENTS}/aaa/services/leads`, boss, { enabled: false });
      assert.equal((await json(await call("GET", ALERTS("aaa"), boss))).data.leadsDelivered, false);
      await call("PUT", `${CLIENTS}/aaa/services/leads`, boss, { enabled: true });

      subscriptions.add("aaa", "Amaltas Resort", 20);
      await subscriptions.pause("aaa", "boss@eazotel.com", null, new Date());
      const { data } = await json(await call("GET", ALERTS("aaa"), boss));
      assert.equal(data.subscriptionServing, false);
      assert.equal(data.leadsDelivered, false);
    });

    it("an admin can't save a property or client that isn't theirs; viewers can't save", async () => {
      assert.equal((await call("PUT", `${ALERTS("aaa")}/11111111`, staff, { sources: all() })).status, 404);
      assert.equal((await call("PUT", `${ALERTS("bbb")}/33333333`, staff, { sources: all() })).status, 404);
      assert.equal((await call("PUT", `${ALERTS("aaa")}/22222222`, staff, { sources: all() })).status, 200);
      assert.equal((await call("PUT", `${ALERTS("aaa")}/99999999`, boss, { sources: all() })).status, 404);
    });

    it("rejects a bad email, a number without enough digits, a missing source", async () => {
      const bad = async (body: unknown) => (await call("PUT", `${ALERTS("aaa")}/11111111`, boss, body)).status;
      assert.equal(await bad({ sources: all({ webform: { emails: ["not-an-email"] } }) }), 400);
      assert.equal(await bad({ sources: all({ eazbot: { phones: ["12345"] } }) }), 400);
      const { google: _google, ...missing } = all();
      assert.equal(await bad({ sources: missing }), 400);
      assert.equal(hotelNotifications.saved.size, 0);
    });
  });

  describe("contacts and the monthly report", () => {
    const REPORT = (ndid: string) => `${CLIENTS}/${ndid}/report-settings`;
    beforeEach(() => {
      hotelNotifications.saved.clear();
      reportSettings = new MemoryReportSettings();
      const amaltas = profiles.rows.get("aaa")!;
      profiles.rows.set("aaa", { ...amaltas, hotelEmail: "Reservas@Amaltas.test", hotelPhone: "+91 98765 00102" });
      users.add({ email: "riya@amaltas.test", ndid: "aaa", displayName: "Riya", phone: "9876500103" });
    });

    it("suggests the client's own email and numbers first, each once, numbers with +country code", async () => {
      await call("PUT", `${CLIENTS}/aaa/notifications/11111111`, boss, {
        sources: Object.fromEntries(
          ["webform", "eazbot", "whatsapp", "facebook", "google"].map((s) => [
            s,
            { email: true, emails: ["sales@amaltas.test"], whatsapp: true, phones: ["919876500102"] },
          ]),
        ),
      });
      const { data } = await json(await call("GET", `${CLIENTS}/aaa/contacts`, boss));
      assert.equal(data.hotelName, "Amaltas Resort");
      assert.deepEqual(data.emails[0], { value: "reservas@amaltas.test", label: "Hotel email", source: "hotel" });
      assert.ok(data.emails.some((e: { value: string; source: string }) => e.value === "riya@amaltas.test" && e.source === "team"));
      assert.ok(data.emails.some((e: { value: string; source: string }) => e.value === "sales@amaltas.test" && e.source === "alerts"));
      assert.deepEqual(data.phones[0], { value: "+919876500102", label: "Hotel phone", source: "hotel" });
      assert.equal(
        data.phones.filter((p: { value: string }) => p.value === "+919876500102").length,
        1,
        "the hotel phone saved in the alerts too is listed once",
      );
      assert.ok(data.phones.some((p: { value: string }) => p.value === "+919876500103"), "a 10-digit team number as Indian");
      assert.equal((await call("GET", `${CLIENTS}/bbb/contacts`, staff)).status, 404, "outside an admin's properties");
    });

    it("shows the monthly report on with gian's defaults until saved, then saves, logs and keeps scope", async () => {
      let { data } = await json(await call("GET", REPORT("aaa"), boss));
      assert.deepEqual(data.defaultEmails, ["reservas@amaltas.test", "owner@amaltas.test"]);
      assert.deepEqual(
        data.properties.map((p: { hid: string; saved: boolean; monthly: boolean; emails: unknown }) => [p.hid, p.saved, p.monthly, p.emails]),
        [
          ["11111111", false, true, null],
          ["22222222", false, true, null],
        ],
      );

      const res = await call("PUT", `${REPORT("aaa")}/11111111`, boss, {
        monthly: true,
        emails: [" GM@Amaltas.test ", "gm@amaltas.test", "riya@amaltas.test"],
      });
      assert.equal(res.status, 200);
      data = (await json(res)).data;
      assert.deepEqual(data.properties[0].emails, ["gm@amaltas.test", "riya@amaltas.test"]);
      assert.equal(data.properties[0].updatedBy, "admin:boss@eazotel.com");
      const logged = auditLog.rows.filter((r) => r.action === "client.report_settings_changed");
      assert.equal(logged.length, 1);
      assert.deepEqual(logged[0]?.changes, { emails: { from: null, to: ["gm@amaltas.test", "riya@amaltas.test"] } });

      await call("PUT", `${REPORT("aaa")}/11111111`, boss, { monthly: true, emails: ["gm@amaltas.test", "riya@amaltas.test"] });
      assert.equal(auditLog.rows.filter((r) => r.action === "client.report_settings_changed").length, 1, "same again: not logged");

      assert.equal((await call("PUT", `${REPORT("aaa")}/11111111`, staff, { monthly: false, emails: [] })).status, 404);
      assert.equal((await call("PUT", `${REPORT("aaa")}/11111111`, boss, { monthly: true, emails: ["nope"] })).status, 400);
    });
  });

  describe("reports and alerts setup screen", () => {
    const SETUP = `${CLIENTS}/setup`;
    beforeEach(() => {
      hotelNotifications.saved.clear();
      reportSettings = new MemoryReportSettings();
      const amaltas = profiles.rows.get("aaa")!;
      profiles.rows.set("aaa", { ...amaltas, hotelEmail: "desk@amaltas.test", hotelPhone: "+919876500102" });
      const midori = profiles.rows.get("bbb")!;
      profiles.rows.set("bbb", { ...midori, hotelEmail: null, hotelPhone: null });
    });

    it("lists every property with who gets the report and the WhatsApp numbers, and what is wrong", async () => {
      const { data } = await json(await call("GET", SETUP, boss));
      const amaltas = data.items.find((c: { ndid: string }) => c.ndid === "aaa");
      const first = amaltas.properties[0];
      assert.deepEqual(first.report.sendsTo, ["desk@amaltas.test", "owner@amaltas.test"], "the defaults");
      assert.deepEqual(first.whatsappNumbers, ["+919876500102"]);
      assert.equal(first.whatsappSourcesOn, 5);
      assert.deepEqual(first.issues, ["alerts_not_saved"]);

      const midori = data.items.find((c: { ndid: string }) => c.ndid === "bbb").properties[0];
      assert.ok(midori.issues.includes("whatsapp_no_number"), "no hotel phone and no extra number");
      assert.ok(midori.issues.includes("report_no_recipient"), "no hotel email and no account holder");
    });

    it("shows each client's subscription; only active ones will get the report; filters by it", async () => {
      subscriptions.rows.clear();
      subscriptions.add("aaa", "Amaltas Resort", 20);
      const { data } = await json(await call("GET", SETUP, boss));
      const amaltas = data.items.find((c: { ndid: string }) => c.ndid === "aaa");
      const corbett = data.items.find((c: { ndid: string }) => c.ndid === "ccc");
      assert.equal(amaltas.subscription.status, "active");
      assert.equal(amaltas.properties[0].report.willSend, true);
      assert.equal(corbett.subscription.status, "none");
      assert.equal(corbett.properties[0].report.willSend, false, "no subscription: no monthly report");

      const active = (await json(await call("GET", `${SETUP}?status=active`, boss))).data;
      assert.deepEqual(active.items.map((c: { ndid: string }) => c.ndid), ["aaa"]);
      const inactive = (await json(await call("GET", `${SETUP}?status=inactive`, boss))).data;
      assert.ok(!inactive.items.some((c: { ndid: string }) => c.ndid === "aaa"));
      subscriptions.rows.clear();
    });

    it("Needs attention leaves out properties that are fine, and an admin sees only theirs", async () => {
      await call("PUT", `${CLIENTS}/aaa/notifications/11111111`, boss, {
        sources: Object.fromEntries(
          ["webform", "eazbot", "whatsapp", "facebook", "google"].map((s) => [
            s,
            { email: true, emails: [], whatsapp: true, phones: [] },
          ]),
        ),
      });
      const { data } = await json(await call("GET", `${SETUP}?onlyIssues=true`, boss));
      const amaltas = data.items.find((c: { ndid: string }) => c.ndid === "aaa");
      assert.deepEqual(
        amaltas.properties.map((p: { hid: string }) => p.hid),
        ["22222222"],
        "11111111 is saved, has a number and a report recipient",
      );

      const mine = (await json(await call("GET", SETUP, staff))).data;
      assert.deepEqual(
        mine.items.map((c: { ndid: string; properties: { hid: string }[] }) => [c.ndid, c.properties.map((p) => p.hid)]),
        [["aaa", ["22222222"]]],
      );
    });
  });

  describe("deleting", () => {
    beforeEach(() => {
      clientArchive.data.clear();
      clientArchive.deleted.length = 0;
      clientArchive.data.set("aaa", { Zucks_profile: 1, Zucks_users: 2, ContactUs: 40, subscriptions: 1 });
    });

    it("is for super admins only, even an admin holding every advanced permission", async () => {
      await admins.update(staff.id, {
        advancedPermissions: ["clients.open_account", "subscriptions.manage", "credits.manage"],
      });
      for (const res of [
        await call("GET", `${CLIENTS}/aaa/deletion-preview`, staff),
        await call("DELETE", `${CLIENTS}/aaa`, staff, { confirmName: "Amaltas Resort" }),
      ]) {
        assert.equal(res.status, 403);
        assert.equal((await json(res)).error.code, "PERMISSION_DENIED");
      }
      assert.equal(clientArchive.deleted.length, 0);
    });

    it("previews exactly what would go", async () => {
      const { data } = await json(await call("GET", `${CLIENTS}/aaa/deletion-preview`, boss));
      assert.equal(data.hotelName, "Amaltas Resort");
      assert.equal(data.total, 44);
      assert.deepEqual(data.collections[0], { collection: "ContactUs", count: 40 });
    });

    it("needs the hotel's name typed exactly (any case, extra spaces ignored)", async () => {
      const wrong = await call("DELETE", `${CLIENTS}/aaa`, boss, { confirmName: "Amaltas" });
      assert.equal(wrong.status, 400);
      assert.equal((await json(wrong)).error.code, "CONFIRMATION_MISMATCH");
      assert.equal((await call("DELETE", `${CLIENTS}/aaa`, boss, {})).status, 400);
      assert.equal(clientArchive.deleted.length, 0);

      const res = await call("DELETE", `${CLIENTS}/aaa`, boss, {
        confirmName: "  amaltas   RESORT ",
        reason: "demo account",
      });
      assert.equal(res.status, 200);
      const { data } = await json(res);
      assert.equal(data.total, 44);
      assert.ok(data.deletionId);
      assert.deepEqual(clientArchive.deleted[0], {
        ndid: "aaa",
        meta: { hotelName: "Amaltas Resort", by: "boss@eazotel.com", reason: "demo account" },
      });
      const entry = auditLog.rows.find((r) => r.action === "client.deleted");
      assert.equal(entry?.targetId, "aaa");
      assert.equal(entry?.details?.records, 44);
      assert.equal(entry?.details?.reason, "demo account");
    });

    it("404 for a client that doesn't exist", async () => {
      assert.equal((await call("DELETE", `${CLIENTS}/nope`, boss, { confirmName: "x" })).status, 404);
    });

    it("the activity line opens with the deleted client's ndid, properties (hids) and the deletion", async () => {
      clientArchive.archivedProperties.set("aaa", [
        { hid: "11111111", name: "Amaltas Jaipur", city: "Jaipur", state: "Rajasthan", country: "India" },
        { hid: "22222222", name: null, city: null, state: null, country: null },
      ]);
      await call("DELETE", `${CLIENTS}/aaa`, boss, { confirmName: "Amaltas Resort", reason: "left" });
      const line = auditLog.rows.find((r) => r.action === "client.deleted")!;
      // the line itself now keeps the hids too
      assert.deepEqual(
        (line.details?.properties as { hid: string }[]).map((p) => p.hid),
        ["11111111", "22222222"],
      );

      profiles.rows.delete("aaa"); // the real archive removes the profile; the fake leaves it
      const res = await call("GET", `${AUDIT}/${line.id}`, boss);
      assert.equal(res.status, 200);
      const { entry, client } = (await json(res)).data;
      assert.equal(entry.action, "client.deleted");
      assert.equal(client.status, "deleted");
      assert.equal(client.ndid, "aaa");
      assert.equal(client.hotelName, "Amaltas Resort");
      assert.deepEqual(
        client.properties.map((p: { hid: string }) => p.hid),
        ["11111111", "22222222"],
      );
      assert.equal(client.properties[0].city, "Jaipur");
      assert.equal(client.deletion.by, "boss@eazotel.com");
      assert.equal(client.deletion.reason, "left");
      assert.equal(client.deletion.total, 44);
      assert.ok(client.deletion.deletionId);
      assert.ok(client.deletion.deletedAt);
    });

    it("the archive can be checked, then deleted for good, and the hids stay as proof", async () => {
      clientArchive.archivedProperties.set("aaa", [
        { hid: "11111111", name: "Amaltas Jaipur", city: "Jaipur", state: null, country: null },
      ]);
      await call("DELETE", `${CLIENTS}/aaa`, boss, { confirmName: "Amaltas Resort" });
      profiles.rows.delete("aaa");
      const deleted = auditLog.rows.find((r) => r.action === "client.deleted")!;
      const deletionId = String(deleted.details?.deletionId);

      // after the delete: nothing left in the live collections, every record still in the archive
      let { client } = (await json(await call("GET", `${AUDIT}/${deleted.id}`, boss))).data;
      assert.equal(client.deletion.archived, 44);
      assert.equal(client.deletion.archivePurgedAt, null);
      const before = (await json(await call("GET", `${DELETIONS}/${deletionId}/leftovers`, boss))).data;
      assert.equal(before.live.total, 0);
      assert.equal(before.archived, 44);

      // super admins only, the hotel's name typed, a real deletion
      assert.equal((await call("DELETE", `${DELETIONS}/${deletionId}/archive`, staff, { confirmName: "Amaltas Resort" })).status, 403);
      const wrong = await call("DELETE", `${DELETIONS}/${deletionId}/archive`, boss, { confirmName: "Amaltas" });
      assert.equal(wrong.status, 400);
      assert.equal((await json(wrong)).error.code, "CONFIRMATION_MISMATCH");
      const missing = await call("DELETE", `${DELETIONS}/nope/archive`, boss, { confirmName: "x" });
      assert.equal(missing.status, 404);
      assert.equal((await json(missing)).error.code, "DELETION_NOT_FOUND");

      const res = await call("DELETE", `${DELETIONS}/${deletionId}/archive`, boss, { confirmName: " amaltas  resort " });
      assert.equal(res.status, 200);
      assert.equal((await json(res)).data.removed, 44);
      const purged = auditLog.rows.find((r) => r.action === "client.archive_purged");
      assert.equal(purged?.targetId, "aaa");
      assert.equal(purged?.details?.records, 44);
      assert.equal(purged?.details?.deletionId, deletionId);

      ({ client } = (await json(await call("GET", `${AUDIT}/${deleted.id}`, boss))).data);
      assert.equal(client.status, "deleted");
      assert.equal(client.deletion.archived, 0);
      assert.equal(client.deletion.archivePurgedBy, "boss@eazotel.com");
      assert.ok(client.deletion.archivePurgedAt);
      assert.deepEqual(
        client.properties.map((p: { hid: string }) => p.hid),
        ["11111111"],
      );
      assert.equal((await json(await call("GET", `${DELETIONS}/${deletionId}/leftovers`, boss))).data.archived, 0);
    });

    it("the archive page lists each deletion with what is still kept, per collection", async () => {
      await call("DELETE", `${CLIENTS}/aaa`, boss, { confirmName: "Amaltas Resort", reason: "left" });
      const deletionId = String(auditLog.rows.find((r) => r.action === "client.deleted")?.details?.deletionId);

      const stored = (await json(await call("GET", DELETIONS, boss))).data;
      const row = stored.items.find((i: { deletionId: string }) => i.deletionId === deletionId);
      assert.ok(row, "a new deletion is listed as stored");
      assert.equal(stored.items[0].deletionId, deletionId, "newest first");
      assert.equal(row.hotelName, "Amaltas Resort");
      assert.equal(row.reason, "left");
      assert.equal(row.archived, 44);
      assert.deepEqual(row.collections[0], { collection: "ContactUs", atDeletion: 40, archived: 40 });
      assert.ok(stored.totals.stored >= 1);
      assert.ok(stored.totals.archivedRecords >= 44);

      assert.equal((await call("GET", DELETIONS, staff)).status, 403);

      await call("DELETE", `${DELETIONS}/${deletionId}/archive`, boss, { confirmName: "Amaltas Resort" });
      const after = (await json(await call("GET", DELETIONS, boss))).data;
      assert.ok(!after.items.some((i: { deletionId: string }) => i.deletionId === deletionId), "gone from stored");
      const purged = (await json(await call("GET", `${DELETIONS}?status=purged`, boss))).data;
      const gone = purged.items.find((i: { deletionId: string }) => i.deletionId === deletionId);
      assert.equal(gone.archived, 0);
      assert.equal(gone.archivePurgedBy, "boss@eazotel.com");
      assert.ok(gone.collections.every((c: { archived: number }) => c.archived === 0));
      assert.equal(after.totals.archivedRecords, stored.totals.archivedRecords - 44);
    });
  });

  describe("activity detail", () => {
    const line = async (entry: Parameters<InMemoryAuditLog["create"]>[0]) => {
      await auditLog.create(entry, new Date());
      return auditLog.rows.at(-1)!.id;
    };

    it("a live client comes with its current properties", async () => {
      const id = await line({ action: "client.updated", actorEmail: boss.email, targetId: "bbb", details: { hotelName: "Midori Hotel" } });
      const { client } = (await json(await call("GET", `${AUDIT}/${id}`, boss))).data;
      assert.equal(client.status, "live");
      assert.equal(client.hotelName, "Midori Hotel");
      assert.equal(client.deletion, null);
      assert.deepEqual(
        client.properties.map((p: { hid: string }) => p.hid),
        ["33333333"],
      );
    });

    it("no client for a line about staff, and what the line recorded when nothing else is left", async () => {
      const login = await line({ action: "login.success", actorEmail: boss.email, targetId: boss.id });
      assert.equal((await json(await call("GET", `${AUDIT}/${login}`, boss))).data.client, null);

      const gone = await line({
        action: "client.deleted",
        actorEmail: boss.email,
        targetId: "never-archived",
        details: { hotelName: "Old Hotel", properties: [{ hid: "99999999", name: "Old Hotel Manali" }] },
      });
      const { client } = (await json(await call("GET", `${AUDIT}/${gone}`, boss))).data;
      assert.equal(client.status, "unknown");
      assert.equal(client.hotelName, "Old Hotel");
      assert.deepEqual(client.properties, [{ hid: "99999999", name: "Old Hotel Manali", city: null, state: null, country: null }]);
    });

    it("404 for an id that isn't in the log, 400 for a malformed one, and only for who may see the log", async () => {
      const missing = await call("GET", `${AUDIT}/ffffffffffffffffffffffff`, boss);
      assert.equal(missing.status, 404);
      assert.equal((await json(missing)).error.code, "AUDIT_ENTRY_NOT_FOUND");
      assert.equal((await call("GET", `${AUDIT}/nope`, boss)).status, 400);

      const id = await line({ action: "client.updated", actorEmail: boss.email, targetId: "bbb" });
      const denied = await call("GET", `${AUDIT}/${id}`, staff);
      assert.equal(denied.status, 403);
      assert.equal((await json(denied)).error.code, "PERMISSION_DENIED");
    });
  });

  describe("editing", () => {
    it("changes only the fields sent, logs old and new values, and clears a field with empty text", async () => {
      await call("PATCH", `${CLIENTS}/aaa`, boss, { hotelPhone: "+91 99999 00000" });
      auditLog.rows.length = 0;

      const res = await call("PATCH", `${CLIENTS}/aaa`, staff, {
        hotelEmail: " Front@Amaltas.TEST ",
        hotelPhone: "",
        properties: { "22222222": { name: "Amaltas Lake Wing", city: "Udaipur" } },
      });
      assert.equal(res.status, 200);
      const { data } = await json(res);
      assert.equal(data.hotelEmail, "front@amaltas.test");
      assert.equal(data.hotelPhone, null);
      assert.equal(data.properties[0].name, "Amaltas Lake Wing");

      const stored = await profiles.findByNdid("aaa");
      assert.equal(stored?.hotelName, "Amaltas Resort", "untouched fields stay");
      assert.equal(stored?.properties[0]?.name, "Amaltas Resort 1", "the other property stays");

      const [entry] = auditLog.rows;
      assert.equal(entry?.action, "client.updated");
      assert.equal(entry?.actorEmail, "staff@eazotel.com");
      assert.equal(entry?.targetId, "aaa");
      assert.deepEqual(entry?.changes?.hotelPhone, { from: "+91 99999 00000", to: null });
      assert.deepEqual(entry?.changes?.["property 22222222 city"], { from: null, to: "Udaipur" });
    });

    it("logs nothing when nothing really changed", async () => {
      const res = await call("PATCH", `${CLIENTS}/aaa`, boss, { hotelEmail: "aaa@hotel.test" });
      assert.equal(res.status, 200);
      assert.equal(auditLog.rows.length, 0);
    });

    it("an admin can't edit a property of the client that isn't theirs, or a client that isn't", async () => {
      const property = await call("PATCH", `${CLIENTS}/aaa`, staff, { properties: { "11111111": { city: "X" } } });
      assert.equal(property.status, 404);
      assert.equal((await json(property)).error.code, "PROPERTY_NOT_FOUND");
      assert.equal((await call("PATCH", `${CLIENTS}/bbb`, staff, { hotelPhone: "1" })).status, 404);
      assert.equal(auditLog.rows.length, 0);
    });

    it("renames the hotel and logs the old and new name", async () => {
      const res = await call("PATCH", `${CLIENTS}/aaa`, boss, { hotelName: "  Amaltas Grand  " });
      assert.equal(res.status, 200);
      assert.equal((await json(res)).data.hotelName, "Amaltas Grand");
      assert.deepEqual(auditLog.rows[0]?.changes?.hotelName, { from: "Amaltas Resort", to: "Amaltas Grand" });
    });

    it("refuses an empty hotel name, a bad email, and an empty change", async () => {
      assert.equal((await call("PATCH", `${CLIENTS}/aaa`, boss, { hotelName: " " })).status, 400);
      assert.equal((await call("PATCH", `${CLIENTS}/aaa`, boss, { hotelEmail: "not-an-email" })).status, 400);
      assert.equal((await call("PATCH", `${CLIENTS}/aaa`, boss, {})).status, 400);
      assert.equal((await profiles.findByNdid("aaa"))?.hotelName, "Amaltas Resort");
    });
  });

  describe("bulk actions and the trash", () => {
    const BULK = `${CLIENTS}/bulk`;
    beforeEach(() => {
      clientTrash.rows.clear();
      subscriptions.rows.clear();
      clientArchive.data.clear();
      clientArchive.deleted.length = 0;
      subscriptions.add("aaa", "Amaltas Resort", 20);
      subscriptions.add("bbb", "Midori Hotel", 5);
    });

    it("moving to the trash hides the client, pauses its time and deletes nothing; restore undoes it", async () => {
      const res = await call("POST", BULK, boss, {
        action: "trash",
        ndids: ["aaa", "ccc"],
        reason: "Duplicate account",
      });
      assert.equal(res.status, 200);
      const { data } = await json(res);
      assert.equal(data.done, 2, "a client without a subscription can go to the trash too");
      assert.equal(data.failed, 0);

      const listed = (await json(await call("GET", CLIENTS, boss))).data.items.map((c: { ndid: string }) => c.ndid);
      assert.deepEqual(listed, ["bbb"], "trashed clients are left out of the list");
      assert.equal((await subscriptions.findByNdid("aaa"))?.staffStop?.kind, "paused", "its paid time is paused");
      assert.equal(clientArchive.deleted.length, 0, "nothing is deleted");

      const page = (await json(await call("GET", `${CLIENTS}/aaa`, boss))).data;
      assert.equal(page.trash.reason, "Duplicate account", "the client page still opens, and says it is in the trash");
      const trash = (await json(await call("GET", `${CLIENTS}/trash`, boss))).data.items;
      assert.deepEqual(trash.map((t: { ndid: string }) => t.ndid).sort(), ["aaa", "ccc"]);
      assert.equal(auditLog.rows.filter((r) => r.action === "client.trashed").length, 2);

      const restored = (await json(await call("POST", BULK, boss, { action: "restore", ndids: ["aaa"] }))).data;
      assert.equal(restored.done, 1);
      assert.equal((await subscriptions.findByNdid("aaa"))?.staffStop, null, "the pause the trash made is undone");
      const back = (await json(await call("GET", CLIENTS, boss))).data.items.map((c: { ndid: string }) => c.ndid);
      assert.deepEqual(back, ["aaa", "bbb"]);
      assert.ok(auditLog.rows.some((r) => r.action === "client.restored" && r.targetId === "aaa"));
    });

    it("pauses several at once, and reports each client on its own line", async () => {
      const { data } = await json(await call("POST", BULK, boss, { action: "pause", ndids: ["aaa", "bbb", "ccc"] }));
      assert.equal(data.done, 2);
      assert.equal(data.failed, 1);
      const ccc = data.results.find((r: { ndid: string }) => r.ndid === "ccc");
      assert.equal(ccc.error, "SUBSCRIPTION_NOT_FOUND", "one failure doesn't stop the others");
      assert.equal((await subscriptions.findByNdid("bbb"))?.staffStop?.kind, "paused");

      const resumed = (await json(await call("POST", BULK, boss, { action: "resume", ndids: ["aaa", "bbb"] }))).data;
      assert.equal(resumed.done, 2);
      assert.equal((await subscriptions.findByNdid("aaa"))?.staffStop, null);
    });

    it("deleting forever needs DELETE and the count typed, and archives each client first", async () => {
      clientArchive.data.set("aaa", { Zucks_profile: 1, ContactUs: 4 });
      clientArchive.data.set("bbb", { Zucks_profile: 1 });
      const wrong = await call("POST", BULK, boss, { action: "delete", ndids: ["aaa", "bbb"], confirm: "DELETE 1" });
      assert.equal(wrong.status, 400);
      assert.equal((await json(wrong)).error.code, "CONFIRMATION_MISMATCH");
      assert.equal(clientArchive.deleted.length, 0);

      await call("POST", BULK, boss, { action: "trash", ndids: ["aaa"] });
      const res = await call("POST", BULK, boss, { action: "delete", ndids: ["aaa", "bbb"], confirm: "delete 2" });
      assert.equal((await json(res)).data.done, 2);
      assert.deepEqual(
        clientArchive.deleted.map((d) => d.ndid),
        ["aaa", "bbb"],
      );
      assert.equal(clientTrash.rows.size, 0, "a deleted client leaves the trash");
    });

    it("needs the right permission per action, and stays within the person's properties", async () => {
      for (const action of ["pause", "trash", "delete"]) {
        const res = await call("POST", BULK, staff, { action, ndids: ["aaa"], confirm: "DELETE 1" });
        assert.equal(res.status, 403, `${action} needs its own permission`);
      }
      assert.equal((await call("GET", `${CLIENTS}/trash`, staff)).status, 403);

      await admins.update(staff.id, { advancedPermissions: ["clients.trash"] });
      const { data } = await json(await call("POST", BULK, staff, { action: "trash", ndids: ["aaa", "bbb"] }));
      assert.equal(data.done, 1);
      assert.equal(data.results.find((r: { ndid: string }) => r.ndid === "bbb").error, "CLIENT_NOT_FOUND");
      assert.ok(!clientTrash.rows.has("bbb"));
      const trash = (await json(await call("GET", `${CLIENTS}/trash`, staff))).data.items;
      assert.deepEqual(
        trash.map((t: { ndid: string }) => t.ndid),
        ["aaa"],
      );
    });

    it("refuses more than 50 clients at a time", async () => {
      const ndids = Array.from({ length: 51 }, (_, i) => `n${i}`);
      assert.equal((await call("POST", BULK, boss, { action: "pause", ndids })).status, 400);
    });
  });

  describe("subscription state boxes and filter", () => {
    beforeEach(() => {
      clientTrash.rows.clear();
      subscriptions.rows.clear();
      subscriptions.add("aaa", "Amaltas Resort", 20);
      subscriptions.add("bbb", "Midori Hotel", 5);
    });
    const ndidsOf = (data: { items: { ndid: string }[] }) => data.items.map((c) => c.ndid);

    it("the first page counts every state, each row says its state, and ?state= filters", async () => {
      const all = (await json(await call("GET", CLIENTS, boss))).data;
      assert.deepEqual(all.stateCounts, { all: 3, active: 1, ending: 1, ended: 0, stopped: 0, none: 1 });
      assert.deepEqual(all.states, { aaa: "active", bbb: "ending", ccc: "none" });

      const ending = (await json(await call("GET", `${CLIENTS}?state=ending`, boss))).data;
      assert.deepEqual(ndidsOf(ending), ["bbb"]);
      assert.equal(ending.stateCounts.all, 3, "the boxes stay the same whichever one is picked");
      assert.deepEqual(ndidsOf((await json(await call("GET", `${CLIENTS}?state=none`, boss))).data), ["ccc"]);
      assert.deepEqual(ndidsOf((await json(await call("GET", `${CLIENTS}?state=ended`, boss))).data), []);

      const searched = (await json(await call("GET", `${CLIENTS}?search=midori`, boss))).data;
      assert.deepEqual(searched.stateCounts, { all: 1, active: 0, ending: 1, ended: 0, stopped: 0, none: 0 }, "counts follow the search");

      const second = (await json(await call("GET", `${CLIENTS}?limit=1&after=aaa`, boss))).data;
      assert.equal(second.stateCounts, undefined, "only the first page carries the boxes");
      assert.equal((await call("GET", `${CLIENTS}?state=paused`, boss)).status, 400);
    });

    it("AI credits clients get the same boxes and filter", async () => {
      const AI = "/api/v1/admin/ai-credits/clients";
      const all = (await json(await call("GET", AI, boss))).data;
      assert.deepEqual(all.stateCounts, { all: 3, active: 1, ending: 1, ended: 0, stopped: 0, none: 1 });
      assert.equal(all.items.find((c: { ndid: string }) => c.ndid === "bbb").state, "ending");
      assert.deepEqual(ndidsOf((await json(await call("GET", `${AI}?state=active`, boss))).data), ["aaa"]);
    });

    it("tells the state of given clients, only within the person's properties", async () => {
      const res = (await json(await call("GET", `${CLIENTS}/states?ndids=aaa,ccc`, boss))).data;
      assert.deepEqual(res.states, { aaa: "active", ccc: "none" });
      const everyone = (await json(await call("GET", `${CLIENTS}/states`, boss))).data;
      assert.deepEqual(everyone.states, { aaa: "active", bbb: "ending" });
      const scoped = (await json(await call("GET", `${CLIENTS}/states?ndids=aaa,bbb,ccc`, staff))).data;
      assert.deepEqual(scoped.states, { aaa: "active" }, "staff hold a property of aaa only");
      const staffBoxes = (await json(await call("GET", CLIENTS, staff))).data.stateCounts;
      assert.deepEqual(staffBoxes, { all: 1, active: 1, ending: 0, ended: 0, stopped: 0, none: 0 });
    });
  });

  describe("test accounts (Eazotel's own dashboards)", () => {
    beforeEach(() => {
      subscriptions.rows.clear();
      clientTrash.rows.clear();
      // bbb and ccc are held by Eazotel / Fielmente logins: test accounts
      users.add({ email: "qa@eazotel.com", ndid: "bbb", displayName: "QA" });
      users.add({ email: "Demo@Fielmente.com", ndid: "ccc", displayName: "Demo" });
      // aaa is a real hotel even with an Eazotel team member and an Eazotel hotel email (like Aroha Palms)
      users.add({ email: "support@eazotel.com", ndid: "aaa", isAdmin: false });
      users.add({ email: "manager@eazotel.com", ndid: "aaa", isAdmin: true });
      profiles.rows.get("aaa")!.hotelEmail = "bookings@eazotel.com";
      subscriptions.add("aaa", "Amaltas Resort", 20);
      subscriptions.add("bbb", "Midori Hotel", 5);
      subscriptions.add("ccc", "Corbett The Grand", 9);
    });

    it("the Clients tab leaves them out and the Test tab shows only them", async () => {
      const real = (await json(await call("GET", CLIENTS, boss))).data.items.map((c: { ndid: string }) => c.ndid);
      assert.deepEqual(real, ["aaa"]);
      const test = (await json(await call("GET", `${CLIENTS}?kind=test`, boss))).data.items.map(
        (c: { ndid: string }) => c.ndid,
      );
      assert.deepEqual(test, ["bbb", "ccc"]);
    });

    it("the subscriptions list splits the same way", async () => {
      const real = (await json(await call("GET", "/api/v1/admin/subscriptions", boss))).data.items.map(
        (s: { ndid: string }) => s.ndid,
      );
      assert.deepEqual(real, ["aaa"]);
      const test = (await json(await call("GET", "/api/v1/admin/subscriptions?kind=test", boss))).data.items
        .map((s: { ndid: string }) => s.ndid)
        .sort();
      assert.deepEqual(test, ["bbb", "ccc"]);
    });

    it("finds a client by any login email, on both lists", async () => {
      const found = (await json(await call("GET", `${CLIENTS}?search=owner@amaltas`, boss))).data.items;
      assert.deepEqual(
        found.map((c: { ndid: string }) => c.ndid),
        ["aaa"],
        "the owner's login, not on the profile",
      );
      const subs = (await json(await call("GET", "/api/v1/admin/subscriptions?search=OWNER@AMALTAS.TEST", boss))).data
        .items;
      assert.deepEqual(
        subs.map((s: { ndid: string }) => s.ndid),
        ["aaa"],
      );
      const test = (await json(await call("GET", `${CLIENTS}?kind=test&search=qa@eazotel`, boss))).data.items;
      assert.deepEqual(
        test.map((c: { ndid: string }) => c.ndid),
        ["bbb"],
      );
    });

    it("an admin sees only test accounts among their own properties", async () => {
      const test = (await json(await call("GET", `${CLIENTS}?kind=test`, staff))).data.items;
      assert.deepEqual(test, [], "staff hold aaa only, which is a real client");
    });
  });

  describe("team phones", () => {
    const PHONES = "/api/v1/admin/team-phones";
    const phoneOf = (email: string) => [...users.records.values()].find((u) => u.email === email)?.phone ?? null;

    beforeEach(() => {
      hotelNotifications.saved.clear();
      profiles.rows.get("aaa")!.hotelPhone = "+91 92582 14866";
      profiles.rows.get("bbb")!.hotelPhone = "9876543210"; // no country code: never guessed
      users.add({ email: "owner@midori.test", ndid: "bbb" });
      users.add({ email: "owner@corbett.test", ndid: "ccc", phone: "+447700900123" });
      users.add({ email: "desk@amaltas.test", ndid: "aaa", isAdmin: false, role: "admin" });
    });

    it("lists account holders with no phone, with the number Fix would save", async () => {
      const { items } = (await json(await call("GET", `${PHONES}/missing-owners`, boss))).data;
      assert.deepEqual(
        items.map((r: { ndid: string; suggestedPhone: string | null }) => [r.ndid, r.suggestedPhone]),
        [
          ["aaa", "+919258214866"],
          ["bbb", null],
        ],
      );
    });

    it("an admin only sees the clients they hold", async () => {
      const { items } = (await json(await call("GET", `${PHONES}/missing-owners`, staff))).data;
      assert.deepEqual(
        items.map((r: { ndid: string }) => r.ndid),
        ["aaa"],
      );
    });

    it("fix fills only empty owner phones, adds the number to every alert list, and keeps switches", async () => {
      await hotelNotifications.save("aaa", "11111111", {
        ...SourceAlertsDefaults.all(),
        webform: { email: false, emails: ["gm@amaltas.test"], whatsapp: false, phones: ["919258214866"] },
      });
      const res = await call("POST", `${PHONES}/fix-owners`, boss, { ndids: ["aaa", "bbb", "ccc", "zzz"] });
      assert.equal(res.status, 200);
      const outcomes = (await json(res)).data.results.map((r: { ndid: string; outcome: string }) => [r.ndid, r.outcome]);
      assert.deepEqual(outcomes, [
        ["aaa", "fixed"],
        ["bbb", "no_hotel_phone"],
        ["ccc", "has_phone"],
        ["zzz", "not_found"],
      ]);

      assert.equal(phoneOf("owner@amaltas.test"), "+919258214866");
      assert.equal(phoneOf("owner@midori.test"), null);
      assert.equal(phoneOf("owner@corbett.test"), "+447700900123", "an existing number is never replaced");
      assert.equal(phoneOf("desk@amaltas.test"), null, "team members are never filled");

      const saved = hotelNotifications.saved.get("aaa/11111111")!;
      assert.deepEqual(saved.webform, {
        email: false,
        emails: ["gm@amaltas.test"],
        whatsapp: false,
        phones: ["919258214866"],
      }, "already listed in another format: not added again, switches untouched");
      assert.deepEqual(saved.eazbot.phones, ["+919258214866"]);
      assert.deepEqual(hotelNotifications.saved.get("aaa/22222222")!.google.phones, ["+919258214866"]);

      assert.equal(auditLog.rows.filter((r) => r.action === "client.owner_phone_filled").length, 1);

      const again = (await json(await call("POST", `${PHONES}/fix-owners`, boss, { ndids: ["aaa"] }))).data;
      assert.equal(again.results[0].outcome, "has_phone", "running it twice changes nothing");
    });

    it("an admin's fix touches only the clients and properties they hold", async () => {
      const { results } = (await json(await call("POST", `${PHONES}/fix-owners`, staff, { ndids: ["aaa", "bbb"] }))).data;
      assert.deepEqual(
        results.map((r: { outcome: string }) => r.outcome),
        ["fixed", "not_found"],
      );
      assert.equal(hotelNotifications.saved.has("aaa/11111111"), false);
      assert.deepEqual(hotelNotifications.saved.get("aaa/22222222")!.webform.phones, ["+919258214866"]);
    });

    it("shows the team, owner first, with each number's alert coverage", async () => {
      const team = (await json(await call("GET", `${PHONES}/aaa`, boss))).data;
      assert.equal(team.suggestedOwnerPhone, "+919258214866");
      assert.deepEqual(
        team.members.map((m: { email: string; isOwner: boolean; alerts: string | null }) => [m.email, m.isOwner, m.alerts]),
        [
          ["owner@amaltas.test", true, null],
          ["desk@amaltas.test", false, null],
        ],
      );
    });

    it("staff can type a member's number and put it on the alert lists", async () => {
      const desk = [...users.records.values()].find((u) => u.email === "desk@amaltas.test")!;
      const res = await call("PUT", `${PHONES}/aaa/${"f".repeat(24)}`, boss, { phone: "98765 43210" });
      assert.equal(res.status, 404, "an id that isn't on this client's team");

      const id = desk.id;
      const saved = await call("PUT", `${PHONES}/aaa/${id}`, boss, { phone: "98765 43210", addToAlerts: true });
      assert.equal(saved.status, 200);
      const member = (await json(saved)).data.members.find((m: { email: string }) => m.email === "desk@amaltas.test");
      assert.deepEqual([member.phone, member.alerts], ["+919876543210", "all"]);
      assert.equal(auditLog.rows.at(-1)!.action, "client.team_phone_changed");

      const bad = await call("PUT", `${PHONES}/aaa/${id}`, boss, { phone: "12345" });
      assert.equal(bad.status, 400);
      const cleared = await call("PUT", `${PHONES}/aaa/${id}`, boss, { phone: "" });
      assert.equal(phoneOf("desk@amaltas.test"), null);
      assert.equal(cleared.status, 200);
    });

    it("a member of another client is not found", async () => {
      const other = [...users.records.values()].find((u) => u.email === "owner@midori.test")!;
      const res = await call("PUT", `${PHONES}/aaa/${other.id}`, boss, { phone: "+919876543210" });
      assert.equal(res.status, 404);
      assert.equal(phoneOf("owner@midori.test"), null);
    });
  });
});
