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
    assert.ok(ViewerAccountsService.loginIdProblem("a.b"));
    assert.ok(ViewerAccountsService.loginIdProblem("no dots here"));
    assert.equal(ViewerAccountsService.emailOf("spectra.northwellness"), "spectra.northwellness@view.invalid");
  });

  it("accepts an email as the Login ID (Spectra, 2026-12-02)", () => {
    for (const ok of [
      "ashoo.bhatnaggar@spectrahospitality.com",
      "navneet.nagpal@spectrahospitality.com",
      "spectra@north.com",
      "first_last+view@mail.co.in",
    ]) {
      assert.equal(ViewerAccountsService.loginIdProblem(ok), null, ok);
    }
    for (const bad of ["a@b", "two@@at.com", "x@-bad.com", ".lead@dot.com", "a..b@c.com", "a b@c.com", "a@b_c.com"]) {
      assert.ok(ViewerAccountsService.loginIdProblem(bad), bad);
    }
    assert.equal(
      ViewerAccountsService.emailOf("ashoo.bhatnaggar@spectrahospitality.com"),
      "ashoo.bhatnaggar_at_spectrahospitality.com@view.invalid",
    );
    assert.equal(ViewerAccountsService.nameFor("ashoo.bhatnaggar@spectrahospitality.com"), "Ashoo Bhatnaggar");
    assert.equal(ViewerAccountsService.nameFor("navneet.nagpal@spectrahospitality.com"), "Navneet Nagpal");
    assert.equal(ViewerAccountsService.nameFor("spectra.northwellness"), "Spectra");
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

  it("makes a login whose Login ID is an email, named from it", async () => {
    const { users, accounts, sessions } = setup();
    const { viewer, password } = await accounts.create(NDID, { loginId: " Ashoo.Bhatnaggar@SpectraHospitality.com " }, OWNER);
    assert.equal(viewer.loginId, "ashoo.bhatnaggar@spectrahospitality.com");
    assert.equal(viewer.name, "Ashoo Bhatnaggar");
    const row = await users.findByEmail("ashoo.bhatnaggar_at_spectrahospitality.com@view.invalid");
    assert.equal(row?.role, "viewer");
    // the real address is never an Eazotel account
    assert.equal(await users.findByEmail("ashoo.bhatnaggar@spectrahospitality.com"), null);

    const signIn = await sessions.login("ASHOO.BHATNAGGAR@spectrahospitality.com", password!);
    assert.equal(signIn.viewer.loginId, "ashoo.bhatnaggar@spectrahospitality.com");
    await assert.rejects(accounts.create(NDID, { loginId: "ashoo.bhatnaggar@spectrahospitality.com" }, OWNER), {
      code: "VIEWER_LOGIN_ID_TAKEN",
    });
  });

  it("refuses an email Login ID that is already an Eazotel account", async () => {
    const { accounts } = setup();
    await assert.rejects(accounts.create(NDID, { name: "Owner", loginId: "owner@northwellness.com" }, OWNER), {
      code: "VIEWER_EMAIL_HAS_ACCOUNT",
    });
  });

  it("makes several at once: both Spectra emails", async () => {
    const { store, activity, accounts } = setup();
    const result = await accounts.createMany(
      NDID,
      [{ loginId: "Ashoo.bhatnaggar@spectrahospitality.com" }, { loginId: "navneet.nagpal@spectrahospitality.com", password: "Spectra#2026" }],
      { access: { hids: ["11111111"], areas: null } },
      OWNER,
    );
    assert.equal(result.rejected, false);
    assert.deepEqual(result.failed, []);
    assert.deepEqual(
      result.created.map((c) => [c.row, c.viewer.loginId, c.viewer.name]),
      [
        [0, "ashoo.bhatnaggar@spectrahospitality.com", "Ashoo Bhatnaggar"],
        [1, "navneet.nagpal@spectrahospitality.com", "Navneet Nagpal"],
      ],
    );
    assert.equal(result.created[0]!.password!.length, PASSWORD_LENGTH);
    assert.equal(result.created[1]!.password, null);
    assert.deepEqual(result.created[0]!.viewer.access, { hids: ["11111111"], areas: null });
    assert.equal(store.rows.size, 2);
    assert.equal(activity.rows.filter((r) => r.action === "team.viewer_added").length, 2);
  });

  it("makes nothing when any row has a problem, and names every problem", async () => {
    const { store, accounts } = setup();
    await accounts.create(NDID, { name: "Spectra", loginId: "spectra.north" }, OWNER);
    const result = await accounts.createMany(
      NDID,
      [
        { loginId: "good@spectrahospitality.com" },
        { loginId: "good@spectrahospitality.com" },
        { loginId: "not-an-email@" },
        { loginId: "spectra.north" },
        { loginId: "owner@northwellness.com" },
        { name: "Short pass", password: "abc" },
        {},
      ],
      {},
      OWNER,
    );
    assert.equal(result.rejected, true);
    assert.deepEqual(
      result.problems.map((p) => [p.row, p.field]),
      [
        [1, "loginId"],
        [2, "loginId"],
        [3, "loginId"],
        [4, "loginId"],
        [5, "password"],
        [6, "name"],
      ],
    );
    assert.equal(store.rows.size, 1);
  });

  it("checkOnly checks and makes nothing; the client limit counts the whole batch", async () => {
    const { store, accounts } = setup();
    const checked = await accounts.createMany(NDID, [{ loginId: "a.person@spectrahospitality.com" }], { checkOnly: true }, OWNER);
    assert.equal(checked.rejected, false);
    assert.equal(store.rows.size, 0);
    const eleven = Array.from({ length: 11 }, (_, i) => ({ loginId: `p${i}@spectrahospitality.com` }));
    await assert.rejects(accounts.createMany(NDID, eleven, {}, OWNER), { code: "VIEWER_INVALID" });
    for (let i = 0; i < 9; i += 1) await accounts.create(NDID, { loginId: `x${i}@spectrahospitality.com` }, OWNER);
    await assert.rejects(
      accounts.createMany(NDID, [{ loginId: "y1@spectrahospitality.com" }, { loginId: "y2@spectrahospitality.com" }], {}, OWNER),
      { code: "VIEWER_INVALID", message: /room for 1 more/ },
    );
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
