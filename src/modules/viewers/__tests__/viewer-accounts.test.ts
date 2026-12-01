import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { InMemoryUsers, testAuthConfig } from "../../auth/__tests__/fakes.js";
import { TokenService } from "../../auth/services/token.service.js";
import { InMemoryActivity } from "../../team/__tests__/fakes.js";
import { PASSWORD_ALPHABET, PASSWORD_LENGTH } from "../constants/viewer-login.js";
import { ViewerAccountsService } from "../services/viewer-accounts.service.js";
import { ViewerSessionService } from "../services/viewer-session.service.js";
import type { ViewerActor } from "../types/viewers.types.js";
import { hotels, InMemoryViewerAccounts, NDID, plainPasswords } from "./fakes.js";

const OWNER: ViewerActor = { kind: "member", id: "owner-1", email: "owner@northwellness.com", name: null };

function setup(visible: (email: string) => Promise<boolean> = async () => true) {
  const users = new InMemoryUsers();
  users.add({ email: "owner@northwellness.com", ndid: NDID, isAdmin: true });
  const store = new InMemoryViewerAccounts();
  const activity = new InMemoryActivity();
  const record = (entries: Parameters<InMemoryActivity["create"]>[0]) => activity.create(entries, new Date());
  const tokens = new TokenService(testAuthConfig());
  const sessions = new ViewerSessionService(store, users, hotels, plainPasswords, tokens, record, "12h", undefined, visible);
  const accounts = new ViewerAccountsService(store, users, hotels, plainPasswords, record, (id) => sessions.forget(id));
  return { users, store, activity, tokens, sessions, accounts };
}

describe("view-only logins: rules", () => {
  it("makes Login IDs as <who>.<hotel>", () => {
    assert.equal(ViewerAccountsService.slug("Spectra Media Pvt.", 16), "spectramediapvt");
    assert.equal(ViewerAccountsService.slug("Café Rosé", 16), "caferose");
    assert.equal(ViewerAccountsService.loginIdProblem("spectra.northwellness"), null);
    assert.ok(ViewerAccountsService.loginIdProblem("spectra"));
    assert.ok(ViewerAccountsService.loginIdProblem("spectra@north.com"));
    assert.ok(ViewerAccountsService.loginIdProblem("a.b"));
    assert.equal(ViewerAccountsService.emailOf("spectra.northwellness"), "spectra.northwellness@view.invalid");
  });

  it("makes passwords that are easy to read out", () => {
    for (let i = 0; i < 50; i += 1) {
      const password = ViewerAccountsService.generatePassword();
      assert.equal(password!.length, PASSWORD_LENGTH);
      for (const ch of password) assert.ok(PASSWORD_ALPHABET.includes(ch), ch);
    }
  });

  it("gives every property and every menu entry except Team management", () => {
    const [first] = ViewerAccountsService.locations([{ hid: "11111111" }]);
    assert.equal(first!.accessScope.usermanagement, false);
    assert.equal(first!.accessScope.enquiriesManagement, true);
    assert.equal(first!.accessScope.leadsManagement, true);
  });
});

describe("view-only logins: managing them", () => {
  it("creates the login and its Zucks_users row, password shown once", async () => {
    const { users, store, activity, accounts } = setup();
    const { viewer, password } = await accounts.create(NDID, { name: "Spectra" }, OWNER);

    assert.equal(viewer.loginId, "spectra.northwellness");
    assert.equal(password!.length, PASSWORD_LENGTH);
    assert.equal("passwordHash" in viewer, false);

    const row = await users.findByEmail("spectra.northwellness@view.invalid");
    assert.equal(row?.role, "viewer");
    assert.equal(row?.isAdmin, false);
    assert.equal(row?.ndid, NDID);
    assert.deepEqual(row?.locations.map((l) => l.hid), ["11111111", "22222222"]);
    // nexon's password field matches no password
    assert.ok(!/^[a-f0-9]{64}$/.test(users.legacyHashes.get(row!.id) ?? ""));

    assert.equal(store.rows.size, 1);
    assert.equal(activity.rows[0]?.action, "team.viewer_added");
  });

  it("suggests a free Login ID when the first is taken", async () => {
    const { accounts } = setup();
    await accounts.create(NDID, { name: "Spectra" }, OWNER);
    assert.equal(await accounts.suggestLoginId(NDID, "Spectra"), "spectra.northwellness-2");
    const second = await accounts.create(NDID, { name: "Spectra" }, OWNER);
    assert.equal(second.viewer.loginId, "spectra.northwellness-2");
  });

  it("refuses a Login ID that is taken or malformed", async () => {
    const { accounts } = setup();
    await accounts.create(NDID, { name: "Spectra", loginId: "spectra.north" }, OWNER);
    await assert.rejects(accounts.create(NDID, { name: "Other", loginId: "Spectra.North" }, OWNER), { code: "VIEWER_LOGIN_ID_TAKEN" });
    await assert.rejects(accounts.create(NDID, { name: "Other", loginId: "no dots here" }, OWNER), { code: "VIEWER_INVALID" });
  });

  it("removes the login and its Zucks_users row", async () => {
    const { users, store, accounts } = setup();
    const { viewer } = await accounts.create(NDID, { name: "Spectra" }, OWNER);
    await accounts.remove(NDID, viewer.id, OWNER);
    assert.equal(store.rows.size, 0);
    assert.equal(await users.findByEmail("spectra.northwellness@view.invalid"), null);
  });

  it("never touches another client's login", async () => {
    const { accounts } = setup();
    const { viewer } = await accounts.create(NDID, { name: "Spectra" }, OWNER);
    await assert.rejects(accounts.remove("other-tenant", viewer.id, OWNER), { code: "VIEWER_NOT_FOUND" });
    await assert.rejects(accounts.resetPassword("other-tenant", viewer.id, OWNER), { code: "VIEWER_NOT_FOUND" });
  });
});

describe("view-only logins: signing in", () => {
  it("signs in with the Login ID (any case) and the password", async () => {
    const { accounts, sessions } = setup();
    const { password } = await accounts.create(NDID, { name: "Spectra" }, OWNER);
    const signIn = await sessions.login(" Spectra.NorthWellness ", password!);
    assert.equal(signIn.viewer.loginId, "spectra.northwellness");
    const account = await sessions.authenticate(signIn.token);
    assert.equal(account.ndid, NDID);
  });

  it("refuses a wrong password, an unknown ID and a switched-off login", async () => {
    const { accounts, sessions } = setup();
    const { viewer, password } = await accounts.create(NDID, { name: "Spectra" }, OWNER);
    await assert.rejects(sessions.login("spectra.northwellness", "wrong"), { code: "VIEWER_LOGIN_FAILED" });
    await assert.rejects(sessions.login("nobody.here", password!), { code: "VIEWER_LOGIN_FAILED" });
    await accounts.setEnabled(NDID, viewer.id, false, OWNER);
    await assert.rejects(sessions.login("spectra.northwellness", password!), { code: "VIEWER_SESSION_ENDED" });
  });

  it("ends open sessions when the password is reset or the login is switched off", async () => {
    const { accounts, sessions } = setup();
    const { viewer, password } = await accounts.create(NDID, { name: "Spectra" }, OWNER);
    const first = await sessions.login("spectra.northwellness", password!);

    const reset = await accounts.resetPassword(NDID, viewer.id, OWNER);
    await assert.rejects(sessions.authenticate(first.token), { code: "VIEWER_SESSION_ENDED" });
    await assert.rejects(sessions.login("spectra.northwellness", password!), { code: "VIEWER_LOGIN_FAILED" });

    const second = await sessions.login("spectra.northwellness", reset.password!);
    await accounts.setEnabled(NDID, viewer.id, false, OWNER);
    await assert.rejects(sessions.authenticate(second.token), { code: "VIEWER_SESSION_ENDED" });
  });

  it("refuses to sign in when nexon / gian can't see the login (another database)", async () => {
    // 2026-12-01: a local gian-new on the old cluster made the login; live nexon said "no such
    // user", the dashboard got no hotels and sent the viewer to onboarding
    const asked: string[] = [];
    const { accounts, sessions, store } = setup(async (email) => {
      asked.push(email);
      return false;
    });
    const { viewer, password } = await accounts.create(NDID, { name: "Spectra" }, OWNER);
    await assert.rejects(sessions.login("spectra.northwellness", password!), { code: "VIEWER_NOT_VISIBLE" });
    assert.deepEqual(asked, ["spectra.northwellness@view.invalid"]);
    // not counted as a sign-in
    assert.equal(store.rows.get(viewer.id)?.lastLoginAt, null);
  });

  it("a view-only token is not an access token anywhere else in gian-new", async () => {
    const { accounts, sessions, tokens } = setup();
    const { password } = await accounts.create(NDID, { name: "Spectra" }, OWNER);
    const { token } = await sessions.login("spectra.northwellness", password!);
    await assert.rejects(tokens.verifyAccessToken(token), { code: "TOKEN_INVALID" });
  });

  it("a normal access token is not a view-only token", async () => {
    const { sessions, tokens } = setup();
    const { token } = await tokens.signAccessToken({
      sub: "u1",
      sid: "s1",
      ndid: NDID,
      email: "owner@northwellness.com",
      role: "superadmin",
      admin: true,
      perms: [],
      props: [],
      staff: false,
    });
    await assert.rejects(sessions.authenticate(token), { code: "VIEWER_SESSION_ENDED" });
  });
});
