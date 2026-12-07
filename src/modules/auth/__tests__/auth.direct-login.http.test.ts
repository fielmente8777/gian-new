import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { LegacyPasswordHash } from "../services/legacy-password-hash.js";
import { cookieOf, readJson, startApp } from "./test-app.js";

// The default since 2026-12-07 (owner): email + password and Google sign in at once; "email me
// a code" is its own way in. AUTH_LOGIN_CODE_METHODS empty.
describe("sign-in without the extra code (AUTH_LOGIN_CODE_METHODS empty)", () => {
  let app: Awaited<ReturnType<typeof startApp>>;

  before(async () => {
    app = await startApp({ AUTH_LOGIN_CODE_METHODS: "" });
    app.users.add({ email: "owner@hotel.test", onboarding: true }, LegacyPasswordHash.of("right-pass-1"));
  });
  after(() => app.close());

  it("a right password gives a session and the refresh cookie at once, and emails nothing", async () => {
    const sent = app.mailbox.sent.length;
    const res = await app.post("/api/v1/auth/login", { email: "owner@hotel.test", password: "right-pass-1" });
    assert.equal(res.status, 200);
    const body = await readJson(res);
    assert.ok(body.data.accessToken);
    assert.equal(body.data.challengeId, undefined);
    assert.ok(cookieOf(res), "refresh cookie set");
    assert.equal(app.mailbox.sent.length, sent);

    const me = await app.get("/api/v1/auth/me", body.data.accessToken);
    assert.equal(me.status, 200);
  });

  it("a wrong password is refused", async () => {
    const res = await app.post("/api/v1/auth/login", { email: "owner@hotel.test", password: "wrong-pass-1" });
    assert.equal(res.status, 401);
    assert.equal((await readJson(res)).error.code, "INVALID_CREDENTIALS");
  });

  it("Google signs an existing account in at once", async () => {
    const res = await app.post("/api/v1/auth/google", { idToken: "google:owner@hotel.test:sub-1" });
    assert.equal(res.status, 200);
    assert.ok((await readJson(res)).data.accessToken);
  });

  it("Google with a new email creates the owner account (201)", async () => {
    const res = await app.post("/api/v1/auth/google", { idToken: "google:new-owner@hotel.test:sub-2" });
    assert.equal(res.status, 201);
    const body = await readJson(res);
    assert.equal(body.data.user.email, "new-owner@hotel.test");
    assert.equal(body.data.user.onboarding, false);
  });

  it("a Google token that can't be checked says why", async () => {
    const res = await app.post("/api/v1/auth/google", { idToken: "not-a-google-token-at-all" });
    assert.equal(res.status, 401);
    const { error } = await readJson(res);
    assert.equal(error.code, "GOOGLE_TOKEN_INVALID");
    assert.equal(error.details[0].field, "idToken");
  });

  it("an unverified Google email is refused with its reason", async () => {
    const res = await app.post("/api/v1/auth/google", { idToken: "google:x@hotel.test:sub-3:unverified" });
    assert.equal(res.status, 401);
    assert.match((await readJson(res)).error.message, /not verified/);
  });

  it("'email me a code' still signs in with the code", async () => {
    const started = await readJson(app.post("/api/v1/auth/otp/request", { email: "owner@hotel.test" }));
    assert.ok(started.data.challengeId);
    const res = await app.verify(started.data.challengeId, "owner@hotel.test");
    assert.equal(res.status, 200);
    assert.ok((await readJson(res)).data.accessToken);
  });
});
