import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { InMemoryUsers, testAuthConfig } from "../../auth/__tests__/fakes.js";
import { TokenService } from "../../auth/services/token.service.js";
import { InMemoryActivity } from "../../team/__tests__/fakes.js";
import type { NewActivityEntry } from "../../team/index.js";
import { ViewerAccessPolicy } from "../services/viewer-access.policy.js";
import { ViewerAccountsService } from "../services/viewer-accounts.service.js";
import { ViewerActivity } from "../services/viewer-activity.service.js";
import { ViewerSessionService } from "../services/viewer-session.service.js";
import type { ViewerAccount, ViewerActor } from "../types/viewers.types.js";
import { hotels, InMemoryViewerAccounts, NDID, plainPasswords } from "./fakes.js";

const STAFF: ViewerActor = { kind: "staff", id: "a1", email: "ops@eazotel.com", name: "Ops" };

function setup() {
  const users = new InMemoryUsers();
  users.add({ email: "owner@northwellness.com", ndid: NDID, isAdmin: true });
  const store = new InMemoryViewerAccounts();
  const activity = new InMemoryActivity();
  const record = (entries: NewActivityEntry[]) => activity.create(entries, new Date());
  const sessions = new ViewerSessionService(store, users, hotels, plainPasswords, new TokenService(testAuthConfig()), record, "12h");
  const accounts = new ViewerAccountsService(store, users, hotels, plainPasswords, record, (id) => sessions.forget(id));
  return { users, store, activity, sessions, accounts };
}

describe("view-only logins: choosing what they see", () => {
  it("limits the login to the picked properties and areas, never Team management", async () => {
    const { users, accounts } = setup();
    const { viewer } = await accounts.create(NDID, { name: "Spectra", access: { hids: ["11111111"], areas: ["leads", "calls"] } }, STAFF);
    assert.deepEqual(viewer.access, { hids: ["11111111"], areas: ["leads", "calls"] });

    const row = await users.findByEmail("spectra.northwellness@view.invalid");
    assert.deepEqual(row?.locations.map((l) => l.hid), ["11111111"]);
    const scopes = new Set(row?.locations[0]?.scopes);
    assert.ok(scopes.has("enquiriesManagement")); // leads
    assert.ok(scopes.has("humanResourceManagement")); // calls (Exotel)
    assert.ok(!scopes.has("whatsapp"));
    assert.ok(!scopes.has("usermanagement"));
  });

  it("stores 'everything picked' as all, so properties and areas added later are included", () => {
    const properties = [{ hid: "11111111" }, { hid: "22222222" }];
    assert.deepEqual(ViewerAccountsService.cleanAccess({ hids: ["22222222", "11111111"], areas: null }, properties), { hids: null, areas: null });
  });

  it("refuses another client's property, an unknown area or an empty choice", () => {
    const properties = [{ hid: "11111111" }];
    assert.throws(() => ViewerAccountsService.cleanAccess({ hids: ["99999999"], areas: null }, properties), { code: "VIEWER_INVALID" });
    assert.throws(() => ViewerAccountsService.cleanAccess({ hids: [], areas: null }, properties), { code: "VIEWER_INVALID" });
    assert.throws(() => ViewerAccountsService.cleanAccess({ hids: null, areas: ["team" as never] }, properties), { code: "VIEWER_INVALID" });
  });

  it("changing access takes effect at once and signs the person out", async () => {
    const { users, accounts, sessions, activity } = setup();
    const { viewer, password } = await accounts.create(NDID, { name: "Spectra" }, STAFF);
    const { token } = await sessions.login("spectra.northwellness", password!);

    const changed = await accounts.setAccess(NDID, viewer.id, { hids: ["22222222"], areas: ["whatsapp"] }, STAFF);
    assert.deepEqual(changed.access, { hids: ["22222222"], areas: ["whatsapp"] });
    await assert.rejects(sessions.authenticate(token), { code: "VIEWER_SESSION_ENDED" });
    const row = await users.findByEmail("spectra.northwellness@view.invalid");
    assert.deepEqual(row?.locations.map((l) => l.hid), ["22222222"]);
    const line = activity.rows.find((r) => r.action === "team.viewer_access_changed");
    assert.match(String(line?.details?.to), /North Wellness Spa · WhatsApp/);
  });
});

describe("view-only logins: typed passwords", () => {
  it("can be made with a password the person chooses", async () => {
    const { accounts, sessions } = setup();
    const result = await accounts.create(NDID, { name: "Spectra", password: "Spectra@2026" }, STAFF);
    assert.equal(result.password, null); // nothing new to show: they typed it
    await sessions.login("spectra.northwellness", "Spectra@2026");
  });

  it("can have its password changed to a typed one", async () => {
    const { accounts, sessions } = setup();
    const { viewer, password } = await accounts.create(NDID, { name: "Spectra" }, STAFF);
    const reset = await accounts.resetPassword(NDID, viewer.id, STAFF, undefined, "NewPass#123");
    assert.equal(reset.password, null);
    await assert.rejects(sessions.login("spectra.northwellness", password!), { code: "VIEWER_LOGIN_FAILED" });
    await sessions.login("spectra.northwellness", "NewPass#123");
  });

  it("refuses a short password or one with spaces around it", async () => {
    const { accounts } = setup();
    await assert.rejects(accounts.create(NDID, { name: "Spectra", password: "short" }, STAFF), { code: "VIEWER_INVALID" });
    const { viewer } = await accounts.create(NDID, { name: "Spectra" }, STAFF);
    await assert.rejects(accounts.resetPassword(NDID, viewer.id, STAFF, undefined, " padded-pass "), { code: "VIEWER_INVALID" });
  });
});

describe("view-only gateway policy: access", () => {
  const policy = new ViewerAccessPolicy();
  const decide = (service: string, path: string, access: ViewerAccount["access"], properties: string[] = []) =>
    policy.decide(service, "GET", ViewerAccessPolicy.clean(path), access, properties);

  it("refuses an area the login doesn't have, on gian and nexon", () => {
    const leadsOnly = { hids: null, areas: ["leads" as const] };
    assert.equal(decide("node", "/api/v1/leads/get", leadsOnly).allowed, true);
    assert.deepEqual(decide("node", "/api/v1/whatsapp/conversations", leadsOnly), { allowed: false, reason: "area" });
    assert.deepEqual(decide("node", "/api/v1/call/getall", leadsOnly), { allowed: false, reason: "area" });
    assert.deepEqual(decide("core", "/razorpay/v1/payments", leadsOnly), { allowed: false, reason: "area" });
    assert.deepEqual(decide("node", "/api/v1/shop-sales/summary", leadsOnly), { allowed: false, reason: "area" });
    assert.equal(decide("node", "/api/v1/shop-sales/summary", { hids: null, areas: ["analytics" as const] }).allowed, true);
    // the account itself is open to every login
    assert.equal(decide("core", "/eazotel/getuser/tok", leadsOnly).allowed, true);
    assert.equal(decide("core", "/user/user-details", leadsOnly).allowed, true);
  });

  it("refuses a property outside the login's properties", () => {
    const one = { hids: ["11111111"], areas: null };
    assert.equal(decide("node", "/api/v1/leads/get", one, ["11111111"]).allowed, true);
    assert.deepEqual(decide("node", "/api/v1/leads/get", one, ["22222222"]), { allowed: false, reason: "property" });
    assert.deepEqual(decide("node", "/api/v1/leads/get", one, ["11111111", "22222222"]), { allowed: false, reason: "property" });
  });

  it("finds the property in the query and in a JSON body", () => {
    assert.deepEqual(ViewerAccessPolicy.propertiesIn({ hid: "1", hId: "2,3" }, { hotelId: "4" }), ["1", "2", "3", "4"]);
    assert.deepEqual(ViewerAccessPolicy.propertiesIn({}, ["hid"]), []);
  });
});

describe("view-only activity", () => {
  const account = { id: "v1", ndid: NDID, userId: "u1", loginId: "spectra.test", name: "Spectra" } as ViewerAccount;

  it("names the reads that matter", () => {
    assert.equal(ViewerActivity.fromRead("node", "GET", "/api/v1/leads/get", { is_export: "1", hid: "1", from: "2026-11-01", to: "2026-11-30" })?.summary, "Exported leads (2026-11-01 to 2026-11-30)");
    assert.equal(ViewerActivity.fromRead("node", "GET", "/api/v1/leads/get/6b0eb82ca39faee112748be2", {})?.action, "viewer.lead_opened");
    assert.equal(ViewerActivity.fromRead("node", "GET", "/api/v1/call/recording/abc", {})?.action, "viewer.recording_played");
    assert.equal(ViewerActivity.fromRead("node", "POST", "/api/v1/otp/send-otp", {})?.action, "viewer.export_code_requested");
    assert.equal(ViewerActivity.fromRead("node", "GET", "/api/v1/leads/get", { page: "2" }), null); // browsing is not logged
  });

  it("logs the same thing once in 5 minutes, as the viewer", async () => {
    let now = 0;
    const lines: NewActivityEntry[] = [];
    const activity = new ViewerActivity(async (entries) => void lines.push(...entries), () => now);
    const page = { action: "viewer.page_opened", summary: "Opened Leads", key: "leads" };
    assert.equal(await activity.track(account, [page]), 1);
    assert.equal(await activity.track(account, [page]), 0);
    now = 5 * 60_000 + 1;
    assert.equal(await activity.track(account, [page]), 1);
    assert.equal(lines[0]?.actor.email, "spectra.test");
    assert.equal(lines[0]?.details?.viewer, "spectra.test");
  });

  it("never fails a page when the log can't be written", async () => {
    const activity = new ViewerActivity(async () => {
      throw new Error("db down");
    });
    assert.equal(await activity.track(account, [{ action: "viewer.page_opened", summary: "Opened Leads" }]), 0);
  });
});
