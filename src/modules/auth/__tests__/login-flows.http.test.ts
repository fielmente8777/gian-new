import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { LegacyPasswordHash } from "../services/legacy-password-hash.js";
import { cookieOf, cookieValue, readJson, startApp } from "./test-app.js";

const refreshWith = (app: Awaited<ReturnType<typeof startApp>>, cookie: string) =>
  fetch(`${app.base}/api/v1/auth/refresh`, { method: "POST", headers: { cookie } });

const otherCode = (code: string) => (code === "000000" ? "111111" : "000000");

describe("login flows over HTTP", () => {
  let app: Awaited<ReturnType<typeof startApp>>;
  const loggedIn: { method: string }[] = [];
  const registered: { method: string }[] = [];

  before(async () => {
    app = await startApp();
    app.users.add({ email: "gm@sunrise.test" }, LegacyPasswordHash.of("sunrise-pass"));
    app.users.add({ email: "off@sunrise.test", isActive: false }, LegacyPasswordHash.of("off-pass"));
    app.users.add({ email: "noacct@sunrise.test", ndid: null }, LegacyPasswordHash.of("na-pass"));
    app.events.on("user.logged_in", (e) => void loggedIn.push(e));
    app.events.on("user.registered", (e) => void registered.push(e));
  });
  after(() => app.close());

  describe("email me a code (no password)", () => {
    it("a known email gets a code that signs in", async () => {
      const started = await app.post("/api/v1/auth/otp/request", { email: "GM@sunrise.test" });
      assert.equal(started.status, 200);
      const pending = (await readJson(started)).data;
      assert.equal(pending.sentTo, "g***@sunrise.test", "a two-letter name keeps one letter");
      const res = await app.verify(pending.challengeId, "gm@sunrise.test");
      assert.equal(res.status, 200);
      assert.equal((await readJson(res)).data.user.email, "gm@sunrise.test");
      assert.equal(loggedIn.at(-1)?.method, "otp");
    });

    it("an unknown email gets the same answer, but no email and no code works", async () => {
      const mails = app.mailbox.sent.length;
      const started = await app.post("/api/v1/auth/otp/request", { email: "stranger@nowhere.test" });
      assert.equal(started.status, 200);
      const pending = (await readJson(started)).data;
      assert.deepEqual(Object.keys(pending).sort(), [
        "challengeId",
        "expiresAt",
        "isNewAccount",
        "purpose",
        "resendAfterSeconds",
        "sentTo",
      ]);
      assert.equal(app.mailbox.sent.length, mails, "nothing is sent to an unknown address");
      const res = await app.post("/api/v1/auth/otp/verify", { challengeId: pending.challengeId, code: "123456" });
      assert.equal(res.status, 401);
      assert.equal((await readJson(res)).error.code, "OTP_INVALID");
    });

    it("an inactive account: password refused at step 1; code-only refused at step 2", async () => {
      const password = await app.post("/api/v1/auth/login", { email: "off@sunrise.test", password: "off-pass" });
      assert.equal(password.status, 403);
      assert.equal((await readJson(password)).error.code, "ACCOUNT_INACTIVE");

      const started = (await readJson(app.post("/api/v1/auth/otp/request", { email: "off@sunrise.test" }))).data;
      const res = await app.verify(started.challengeId, "off@sunrise.test");
      assert.equal(res.status, 403);
      assert.equal((await readJson(res)).error.code, "ACCOUNT_INACTIVE");
    });

    it("an account with no tenant cannot sign in (ACCOUNT_NOT_READY)", async () => {
      const res = await app.post("/api/v1/auth/login", { email: "noacct@sunrise.test", password: "na-pass" });
      assert.equal(res.status, 403);
      assert.equal((await readJson(res)).error.code, "ACCOUNT_NOT_READY");
    });
  });

  describe("step 2 rules", () => {
    it("wrong code → 401 OTP_INVALID with attempts left; the code then still works", async () => {
      const { challengeId } = (
        await readJson(app.post("/api/v1/auth/login", { email: "gm@sunrise.test", password: "sunrise-pass" }))
      ).data;
      const right = app.mailbox.codeFor("gm@sunrise.test");
      const wrong = await app.post("/api/v1/auth/otp/verify", { challengeId, code: otherCode(right) });
      assert.equal(wrong.status, 401);
      const body = await readJson(wrong);
      assert.equal(body.error.code, "OTP_INVALID");
      assert.match(body.error.message, /4 attempts left/);
      assert.equal((await app.post("/api/v1/auth/otp/verify", { challengeId, code: right })).status, 200);
    });

    it("a used code → 400 OTP_EXPIRED", async () => {
      const { challengeId } = (
        await readJson(app.post("/api/v1/auth/login", { email: "gm@sunrise.test", password: "sunrise-pass" }))
      ).data;
      const code = app.mailbox.codeFor("gm@sunrise.test");
      assert.equal((await app.post("/api/v1/auth/otp/verify", { challengeId, code })).status, 200);
      const again = await app.post("/api/v1/auth/otp/verify", { challengeId, code });
      assert.equal(again.status, 400);
      assert.equal((await readJson(again)).error.code, "OTP_EXPIRED");
    });

    it("bad input → 400 VALIDATION_FAILED naming the fields", async () => {
      const res = await app.post("/api/v1/auth/otp/verify", { challengeId: "abc", code: "12ab" });
      assert.equal(res.status, 400);
      const body = await readJson(res);
      assert.equal(body.error.code, "VALIDATION_FAILED");
      assert.deepEqual(body.error.details.map((d: { field: string }) => d.field).sort(), ["challengeId", "code"]);
    });

    it("resend: too early → 429 OTP_RESEND_UNAVAILABLE; after the wait a new code works and the old one does not", async () => {
      const { challengeId } = (await readJson(app.post("/api/v1/auth/otp/request", { email: "gm@sunrise.test" }))).data;
      const first = app.mailbox.codeFor("gm@sunrise.test");
      const early = await app.post("/api/v1/auth/otp/resend", { challengeId });
      assert.equal(early.status, 429);
      assert.equal((await readJson(early)).error.code, "OTP_RESEND_UNAVAILABLE");

      app.challenges.age(challengeId, 61_000);
      const resent = await app.post("/api/v1/auth/otp/resend", { challengeId });
      assert.equal(resent.status, 200);
      const second = app.mailbox.codeFor("gm@sunrise.test");
      if (second !== first) {
        assert.equal((await app.post("/api/v1/auth/otp/verify", { challengeId, code: first })).status, 401);
      }
      assert.equal((await app.post("/api/v1/auth/otp/verify", { challengeId, code: second })).status, 200);
    });

    it("an expired code → 400 OTP_EXPIRED", async () => {
      const { challengeId } = (await readJson(app.post("/api/v1/auth/otp/request", { email: "gm@sunrise.test" }))).data;
      app.challenges.age(challengeId, 301_000);
      const res = await app.verify(challengeId, "gm@sunrise.test");
      assert.equal(res.status, 400);
      assert.equal((await readJson(res)).error.code, "OTP_EXPIRED");
    });
  });

  describe("sign-up", () => {
    it("two sign-ups with one email: the first code creates the account, the second gets 409 EMAIL_TAKEN", async () => {
      const body = { email: "race@hotel.test", password: "long-enough-1", name: "Race" };
      const a = (await readJson(app.post("/api/v1/auth/register", body))).data;
      const codeA = app.mailbox.codeFor("race@hotel.test");
      const b = (await readJson(app.post("/api/v1/auth/register", body))).data;
      const codeB = app.mailbox.codeFor("race@hotel.test");

      assert.equal(
        (await app.post("/api/v1/auth/otp/verify", { challengeId: a.challengeId, code: codeA })).status,
        201,
      );
      const second = await app.post("/api/v1/auth/otp/verify", { challengeId: b.challengeId, code: codeB });
      assert.equal(second.status, 409);
      assert.equal((await readJson(second)).error.code, "EMAIL_TAKEN");
      assert.equal(registered.at(-1)?.method, "password");
    });

    it("a password shorter than 8 characters is refused before any email", async () => {
      const mails = app.mailbox.sent.length;
      const res = await app.post("/api/v1/auth/register", { email: "short@hotel.test", password: "short", name: "S" });
      assert.equal(res.status, 400);
      assert.equal(app.mailbox.sent.length, mails);
    });
  });

  describe("forgotten password", () => {
    it("reset with the emailed code: new password works, the old one does not, every device is signed out", async () => {
      app.users.add({ email: "reset@hotel.test" }, LegacyPasswordHash.of("old-password-1"));
      const phone = await app.signIn("reset@hotel.test", "old-password-1");
      const laptop = await app.signIn("reset@hotel.test", "old-password-1");

      const started = await app.post("/api/v1/auth/password/forgot", { email: "reset@hotel.test" });
      assert.equal(started.status, 200);
      const pending = (await readJson(started)).data;
      assert.equal(pending.purpose, "password_reset");
      assert.match(app.mailbox.sent.at(-1)!.subject, /password reset code/);

      const res = await app.post("/api/v1/auth/password/reset", {
        challengeId: pending.challengeId,
        code: app.mailbox.codeFor("reset@hotel.test"),
        newPassword: "new-password-2",
      });
      assert.equal(res.status, 204);

      for (const login of [phone, laptop]) {
        assert.equal((await refreshWith(app, cookieValue(cookieOf(login)))).status, 401);
      }
      const old = await app.post("/api/v1/auth/login", { email: "reset@hotel.test", password: "old-password-1" });
      assert.equal(old.status, 401);
      await app.signIn("reset@hotel.test", "new-password-2");
      const user = await app.users.findByEmail("reset@hotel.test");
      assert.equal(app.users.legacyHashes.get(user!.id), LegacyPasswordHash.of("new-password-2"), "nexon too");
    });

    it("a hotel that signed up with Google sets its own password with the emailed code", async () => {
      const google = (await readJson(app.post("/api/v1/auth/google", { idToken: "google:gp@hotel.test:sub-gp" }))).data;
      assert.equal((await app.verify(google.challengeId, "gp@hotel.test")).status, 201);

      const forgot = (await readJson(app.post("/api/v1/auth/password/forgot", { email: "gp@hotel.test" }))).data;
      const reset = (newPassword: string) =>
        app.post("/api/v1/auth/password/reset", {
          challengeId: forgot.challengeId,
          code: app.mailbox.codeFor("gp@hotel.test"),
          newPassword,
        });
      assert.equal((await reset(["Eazotel", "123"].join("@"))).status, 400, "not the old shared password");
      assert.equal((await reset("our-own-password-1")).status, 204);
      await app.signIn("gp@hotel.test", "our-own-password-1");
    });

    it("an unknown email gets the same answer and nothing is sent", async () => {
      const mails = app.mailbox.sent.length;
      const res = await app.post("/api/v1/auth/password/forgot", { email: "ghost@hotel.test" });
      assert.equal(res.status, 200);
      assert.equal((await readJson(res)).data.purpose, "password_reset");
      assert.equal(app.mailbox.sent.length, mails);
    });

    it("a reset code cannot sign in, and a sign-in code cannot reset a password", async () => {
      const reset = (await readJson(app.post("/api/v1/auth/password/forgot", { email: "gm@sunrise.test" }))).data;
      const atLogin = await app.verify(reset.challengeId, "gm@sunrise.test");
      assert.equal(atLogin.status, 400);
      assert.equal((await readJson(atLogin)).error.code, "OTP_EXPIRED");

      const login = (await readJson(app.post("/api/v1/auth/otp/request", { email: "gm@sunrise.test" }))).data;
      const atReset = await app.post("/api/v1/auth/password/reset", {
        challengeId: login.challengeId,
        code: app.mailbox.codeFor("gm@sunrise.test"),
        newPassword: "hijacked-pass-1",
      });
      assert.equal(atReset.status, 400);
      assert.equal((await readJson(atReset)).error.code, "OTP_EXPIRED");
      await app.signIn("gm@sunrise.test", "sunrise-pass");
    });

    it("the reset code can be sent again after the wait", async () => {
      const reset = (await readJson(app.post("/api/v1/auth/password/forgot", { email: "gm@sunrise.test" }))).data;
      app.challenges.age(reset.challengeId, 61_000);
      const res = await app.post("/api/v1/auth/password/forgot/resend", { challengeId: reset.challengeId });
      assert.equal(res.status, 200);
      assert.equal((await readJson(res)).data.purpose, "password_reset");
    });
  });

  describe("devices (sessions)", () => {
    it("lists every signed-in device, marks this one, signs one out, then all", async () => {
      app.users.add({ email: "devices@hotel.test" }, LegacyPasswordHash.of("devices-pass"));
      const android = { "x-client-platform": "android", "x-device-id": "pixel-8" };
      const phone = await app.signIn("devices@hotel.test", "devices-pass", android);
      const phoneBody = (await readJson(phone)).data;
      const laptop = await app.signIn("devices@hotel.test", "devices-pass");
      const laptopToken = (await readJson(laptop)).data.accessToken;

      const list = await readJson(app.get("/api/v1/auth/sessions", laptopToken));
      assert.equal(list.data.length, 2);
      const [newest, older] = list.data;
      assert.equal(newest.current, true);
      assert.equal(newest.platform, "web");
      assert.equal(older.current, false);
      assert.equal(older.platform, "android");
      assert.equal(older.deviceId, "pixel-8");

      const ended = await app.del(`/api/v1/auth/sessions/${older.sessionId}`, laptopToken);
      assert.equal(ended.status, 204);
      const phoneRefresh = await app.post("/api/v1/auth/refresh", { refreshToken: phoneBody.refreshToken }, android);
      assert.equal(phoneRefresh.status, 401, "the phone is signed out");
      assert.equal((await readJson(app.get("/api/v1/auth/sessions", laptopToken))).data.length, 1);

      const missing = await app.del(`/api/v1/auth/sessions/${older.sessionId}`, laptopToken);
      assert.equal(missing.status, 404);
      assert.equal((await readJson(missing)).error.code, "SESSION_NOT_FOUND");

      const all = await app.post("/api/v1/auth/logout-all", {}, { authorization: `Bearer ${laptopToken}` });
      assert.equal(all.status, 204);
      assert.ok(cookieOf(all)?.includes("ez_rt=;"), "this browser's cookie is cleared");
      assert.equal((await refreshWith(app, cookieValue(cookieOf(laptop)))).status, 401);
    });

    it("cannot end another user's session", async () => {
      app.users.add({ email: "a@two.test" }, LegacyPasswordHash.of("a-password"));
      app.users.add({ email: "b@two.test" }, LegacyPasswordHash.of("b-password"));
      const a = (await readJson(app.signIn("a@two.test", "a-password"))).data.accessToken;
      const b = await app.signIn("b@two.test", "b-password");
      const bSessions = await readJson(app.get("/api/v1/auth/sessions", (await readJson(b.clone())).data.accessToken));
      const res = await app.del(`/api/v1/auth/sessions/${bSessions.data[0].sessionId}`, a);
      assert.equal(res.status, 404);
      assert.equal((await refreshWith(app, cookieValue(cookieOf(b)))).status, 200, "b is still signed in");
    });

    it("needs a token", async () => {
      const res = await fetch(`${app.base}/api/v1/auth/sessions`);
      assert.equal(res.status, 401);
    });
  });
});

describe("login limits over HTTP", () => {
  it("AUTH_OTP_MAX_PER_HOUR: an address gets no more codes that hour (429 OTP_HOURLY_LIMIT)", async () => {
    const app = await startApp({ AUTH_OTP_MAX_PER_HOUR: "2" });
    try {
      app.users.add({ email: "busy@hotel.test" }, LegacyPasswordHash.of("busy-pass"));
      for (let i = 0; i < 2; i++) {
        assert.equal((await app.post("/api/v1/auth/otp/request", { email: "busy@hotel.test" })).status, 200);
      }
      const blocked = await app.post("/api/v1/auth/otp/request", { email: "busy@hotel.test" });
      assert.equal(blocked.status, 429);
      assert.equal((await readJson(blocked)).error.code, "OTP_HOURLY_LIMIT");
      assert.equal(app.mailbox.countTo("busy@hotel.test"), 2);
    } finally {
      app.close();
    }
  });

  it("AUTH_OTP_REQUEST_LIMIT: code requests per IP + email (429 RATE_LIMITED)", async () => {
    const app = await startApp({ AUTH_OTP_REQUEST_LIMIT: "2" });
    try {
      for (let i = 0; i < 2; i++) await app.post("/api/v1/auth/otp/request", { email: "flood@hotel.test" });
      const blocked = await app.post("/api/v1/auth/otp/request", { email: "flood@hotel.test" });
      assert.equal(blocked.status, 429);
      assert.equal((await readJson(blocked)).error.code, "RATE_LIMITED");
    } finally {
      app.close();
    }
  });

  it("AUTH_OTP_VERIFY_FAILURE_LIMIT: wrong codes per IP over all challenges (429 RATE_LIMITED)", async () => {
    const app = await startApp({ AUTH_OTP_VERIFY_FAILURE_LIMIT: "2" });
    try {
      app.users.add({ email: "guess@hotel.test" }, LegacyPasswordHash.of("guess-pass"));
      const { challengeId } = (await readJson(app.post("/api/v1/auth/otp/request", { email: "guess@hotel.test" })))
        .data;
      const wrong = otherCode(app.mailbox.codeFor("guess@hotel.test"));
      for (let i = 0; i < 2; i++) await app.post("/api/v1/auth/otp/verify", { challengeId, code: wrong });
      const blocked = await app.post("/api/v1/auth/otp/verify", { challengeId, code: wrong });
      assert.equal(blocked.status, 429);
      assert.equal((await readJson(blocked)).error.code, "RATE_LIMITED");
    } finally {
      app.close();
    }
  });

  it("the mail server is down → 503 OTP_SEND_FAILED, and the login can simply be tried again", async () => {
    const app = await startApp();
    try {
      app.users.add({ email: "smtp@hotel.test" }, LegacyPasswordHash.of("smtp-pass"));
      app.mailbox.failing = true;
      const res = await app.post("/api/v1/auth/login", { email: "smtp@hotel.test", password: "smtp-pass" });
      assert.equal(res.status, 503);
      assert.equal((await readJson(res)).error.code, "OTP_SEND_FAILED");
      app.mailbox.failing = false;
      await app.signIn("smtp@hotel.test", "smtp-pass");
    } finally {
      app.close();
    }
  });
});
