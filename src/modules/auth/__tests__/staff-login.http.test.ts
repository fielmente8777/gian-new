import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { decodeJwt } from "jose";

import { LegacyPasswordHash } from "../services/legacy-password-hash.js";
import { LegacyTokenStrategy } from "../strategies/legacy-token.strategy.js";
import { cookieOf, readJson, startApp } from "./test-app.js";

// Live settings (no code after a password or Google, 2026-12-22). Staff can open every client's
// account, so only a proven mailbox (Google or the emailed code) makes a sign-in staff.
describe("who may open client accounts, per way of signing in", () => {
  let app: Awaited<ReturnType<typeof startApp>>;
  const LOGIN = "/api/v1/auth/login";

  before(async () => {
    app = await startApp({ AUTH_LOGIN_CODE_METHODS: "" });
    for (const email of ["boss@eazotel.com", "odd@hotel.test"]) {
      app.users.add({ email, googleId: `sub-${email}` }, LegacyPasswordHash.of("right-pass-1"));
    }
  });
  after(() => app.close());

  it("Eazotel and Fielmente sign in at once with a password or Google, no email, and both are staff", async () => {
    const sent = app.mailbox.sent.length;
    const byPassword = await app.post(LOGIN, { email: "Boss@Eazotel.com", password: "right-pass-1" });
    assert.ok(cookieOf(byPassword));
    const password = (await readJson(byPassword)).data;
    assert.equal(password.isStaff, true);
    assert.equal(decodeJwt(password.accessToken).staff, true);

    const byGoogle = await app.post("/api/v1/auth/google", { idToken: "google:boss@eazotel.com:sub-boss@eazotel.com" });
    assert.ok(cookieOf(byGoogle));
    const google = (await readJson(byGoogle)).data;
    assert.equal(google.isStaff, true);
    assert.equal(decodeJwt(google.accessToken).staff, true);
    assert.equal(app.mailbox.sent.length, sent);
  });

  it("AUTH_STAFF_CODE_METHODS brings back the code after a staff password or Google, then staff", async () => {
    const strict = await startApp({ AUTH_LOGIN_CODE_METHODS: "", AUTH_STAFF_CODE_METHODS: "password,google" });
    try {
      strict.users.add({ email: "boss@eazotel.com", googleId: "sub-boss@eazotel.com" }, LegacyPasswordHash.of("right-pass-1"));
      strict.users.add({ email: "odd@hotel.test" }, LegacyPasswordHash.of("right-pass-1"));
      const starts = [
        () => strict.post(LOGIN, { email: "Boss@Eazotel.com", password: "right-pass-1" }),
        () => strict.post("/api/v1/auth/google", { idToken: "google:boss@eazotel.com:sub-boss@eazotel.com" }),
      ];
      for (const start of starts) {
        const res = await start();
        const { data } = await readJson(res);
        assert.equal(data.accessToken, undefined);
        assert.equal(cookieOf(res), undefined);
        const done = await readJson(strict.verify(data.challengeId, "boss@eazotel.com"));
        assert.equal(done.data.isStaff, true);
      }
      // hotels still sign in at once
      const hotel = await readJson(strict.post(LOGIN, { email: "odd@hotel.test", password: "right-pass-1" }));
      assert.ok(hotel.data.accessToken);
    } finally {
      await strict.close();
    }
  });

  it("the company's own login: password or Google alone, no email, and staff", async () => {
    const email = "sachin@fielmente.com";
    app.users.add({ email, googleId: `sub-${email}` }, LegacyPasswordHash.of("right-pass-1"));
    const sent = app.mailbox.sent.length;
    for (const res of [
      await app.post(LOGIN, { email: "Sachin@Fielmente.com", password: "right-pass-1" }),
      await app.post("/api/v1/auth/google", { idToken: `google:${email}:sub-${email}` }),
    ]) {
      const { data } = await readJson(res);
      assert.ok(cookieOf(res));
      assert.equal(data.isStaff, true);
      assert.equal(decodeJwt(data.accessToken).staff, true);
    }
    assert.equal(app.mailbox.sent.length, sent);
    assert.equal((await app.post(LOGIN, { email, password: "wrong-pass-1" })).status, 401);
  });

  it("a wrong password is refused and emails nothing", async () => {
    const sent = app.mailbox.sent.length;
    assert.equal((await app.post(LOGIN, { email: "boss@eazotel.com", password: "wrong-pass-1" })).status, 401);
    assert.equal(app.mailbox.sent.length, sent);
  });

  it("hotels sign in with a password or Google at once, never as staff, and get no email", async () => {
    const sent = app.mailbox.sent.length;
    for (const res of [
      await app.post(LOGIN, { email: "odd@hotel.test", password: "right-pass-1" }),
      await app.post("/api/v1/auth/google", { idToken: "google:odd@hotel.test:sub-odd@hotel.test" }),
    ]) {
      const { data } = await readJson(res);
      assert.ok(cookieOf(res));
      assert.equal(data.isStaff, false);
    }
    assert.equal(app.mailbox.sent.length, sent);
  });

  it("the code-only sign-in is staff on our domains, not elsewhere", async () => {
    const byCode = async (email: string) => {
      const { data } = await readJson(app.post("/api/v1/auth/otp/request", { email }));
      return (await readJson(app.verify(data.challengeId, email))).data.isStaff;
    };
    assert.equal(await byCode("boss@eazotel.com"), true);
    assert.equal(await byCode("odd@hotel.test"), false);
  });

  it("an old nexon token is never staff, also when the account is linked to Google", async () => {
    const strategy = new LegacyTokenStrategy(app.legacy, app.users);
    const context = await strategy.authenticate(await app.legacy.sign("boss@eazotel.com"));
    assert.equal(context.isStaff, false);
  });
});
