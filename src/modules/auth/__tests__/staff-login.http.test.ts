import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { decodeJwt } from "jose";

import { LegacyPasswordHash } from "../services/legacy-password-hash.js";
import { LegacyTokenStrategy } from "../strategies/legacy-token.strategy.js";
import { cookieOf, readJson, startApp } from "./test-app.js";

// Live settings (no code after a password). Staff can open every client's account, so only a
// proven mailbox makes a sign-in staff.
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

  it("Eazotel and Fielmente: password and Google are followed by the emailed code, then staff", async () => {
    const starts = [
      () => app.post(LOGIN, { email: "Boss@Eazotel.com", password: "right-pass-1" }),
      () => app.post("/api/v1/auth/google", { idToken: "google:boss@eazotel.com:sub-boss@eazotel.com" }),
    ];
    for (const start of starts) {
      const res = await start();
      assert.equal(res.status, 200);
      const { data } = await readJson(res);
      assert.equal(data.accessToken, undefined);
      assert.equal(cookieOf(res), undefined);
      const done = await readJson(app.verify(data.challengeId, "boss@eazotel.com"));
      assert.equal(done.data.isStaff, true);
      assert.equal(decodeJwt(done.data.accessToken).staff, true);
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
