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

  it("a password signs in at once and emails nothing, never as staff", async () => {
    const sent = app.mailbox.sent.length;
    for (const email of ["boss@eazotel.com", "odd@hotel.test"]) {
      const res = await app.post(LOGIN, { email, password: "right-pass-1" });
      const { data } = await readJson(res);
      assert.ok(cookieOf(res), email);
      assert.equal(data.isStaff, false, email);
      assert.equal(decodeJwt(data.accessToken).staff, false, email);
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
