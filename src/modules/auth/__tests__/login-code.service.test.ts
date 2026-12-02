import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { pino } from "pino";

import { LoginCodeMailer } from "../services/login-code.mailer.js";
import { LoginCodeService, type CodeRequest } from "../services/login-code.service.js";
import { FakeMailbox, InMemoryLoginChallenges } from "./fakes.js";

const SETTINGS = { ttlSeconds: 300, maxAttempts: 3, resendSeconds: 60, maxSends: 3, maxPerHour: 5 };

const request = (overrides: Partial<CodeRequest> = {}): CodeRequest => ({
  purpose: "login",
  method: "otp",
  userId: "65f0c2a1e4b0a1b2c3d4e5f6",
  email: "Owner@Hotel.test",
  decoy: false,
  staff: false,
  googleSub: null,
  signup: null,
  ip: "10.0.0.1",
  ...overrides,
});

describe("LoginCodeService", () => {
  let store: InMemoryLoginChallenges;
  let mailbox: FakeMailbox;
  let clock: number;
  let codes: LoginCodeService;

  beforeEach(() => {
    store = new InMemoryLoginChallenges();
    mailbox = new FakeMailbox();
    clock = Date.parse("2026-12-01T10:00:00Z");
    codes = new LoginCodeService(
      store,
      new LoginCodeMailer(mailbox),
      SETTINGS,
      pino({ level: "silent" }),
      () => new Date(clock),
    );
  });

  it("emails a 6-digit code to the lower-cased address and stores only its hash", async () => {
    const issued = await codes.issue(request());
    assert.equal(mailbox.sent.length, 1);
    assert.equal(mailbox.sent[0]!.to, "owner@hotel.test");
    assert.match(mailbox.sent[0]!.subject, /^\d{6} is your Eazotel sign-in code$/);
    const code = mailbox.codeFor();
    const stored = store.rows.get(issued.challengeId)!;
    assert.notEqual(stored.codeHash, code);
    assert.equal(JSON.stringify(stored).includes(code), false, "the code itself is never stored");
    assert.deepEqual(
      { purpose: issued.purpose, sentTo: issued.sentTo, resend: issued.resendAfterSeconds },
      { purpose: "login", sentTo: "ow***@hotel.test", resend: 60 },
    );
    assert.equal(issued.expiresAt.getTime(), clock + 300_000);
  });

  it("each purpose has its own wording", async () => {
    await codes.issue(request({ purpose: "register", userId: null, email: "a@x.test" }));
    await codes.issue(request({ purpose: "password_reset", email: "b@x.test" }));
    assert.match(mailbox.sent[0]!.subject, /sign-up code/);
    assert.match(mailbox.sent[1]!.subject, /password reset code/);
  });

  it("the right code works once", async () => {
    const { challengeId } = await codes.issue(request());
    const challenge = await codes.verify(challengeId, mailbox.codeFor(), ["login"]);
    assert.equal(challenge.userId, "65f0c2a1e4b0a1b2c3d4e5f6");
    await assert.rejects(codes.verify(challengeId, mailbox.codeFor(), ["login"]), { code: "OTP_EXPIRED" });
  });

  it("wrong codes count down, then lock the challenge even for the right code", async () => {
    const { challengeId } = await codes.issue(request());
    const right = mailbox.codeFor();
    const wrong = right === "000000" ? "111111" : "000000";
    await assert.rejects(codes.verify(challengeId, wrong, ["login"]), { code: "OTP_INVALID", attemptsLeft: 2 });
    await assert.rejects(codes.verify(challengeId, wrong, ["login"]), { code: "OTP_INVALID", attemptsLeft: 1 });
    await assert.rejects(codes.verify(challengeId, wrong, ["login"]), { code: "OTP_ATTEMPTS_EXCEEDED" });
    await assert.rejects(codes.verify(challengeId, right, ["login"]), { code: "OTP_ATTEMPTS_EXCEEDED" });
  });

  it("an expired code is refused", async () => {
    const { challengeId } = await codes.issue(request());
    clock += 300_000;
    await assert.rejects(codes.verify(challengeId, mailbox.codeFor(), ["login"]), { code: "OTP_EXPIRED" });
  });

  it("a code for another step is refused before an attempt is counted", async () => {
    const { challengeId } = await codes.issue(request({ purpose: "password_reset" }));
    await assert.rejects(codes.verify(challengeId, mailbox.codeFor(), ["login", "register"]), {
      code: "OTP_EXPIRED",
    });
    assert.equal(store.rows.get(challengeId)!.attempts, 0);
    // still usable for its own step
    await codes.verify(challengeId, mailbox.codeFor(), ["password_reset"]);
  });

  it("an unknown challenge id is OTP_EXPIRED", async () => {
    await assert.rejects(codes.verify("1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed", "123456", ["login"]), {
      code: "OTP_EXPIRED",
    });
  });

  it("resend: not before the wait; then a new code replaces the old one; capped per challenge", async () => {
    const { challengeId } = await codes.issue(request());
    const first = mailbox.codeFor();
    await assert.rejects(codes.resend(challengeId, ["login"]), { code: "OTP_RESEND_UNAVAILABLE" });

    clock += 60_000;
    const again = await codes.resend(challengeId, ["login"]);
    assert.equal(again.challengeId, challengeId);
    assert.equal(again.expiresAt.getTime(), clock + 300_000, "a new code gets a full lifetime");
    const second = mailbox.codeFor();
    if (first !== second) {
      await assert.rejects(codes.verify(challengeId, first, ["login"]), { code: "OTP_INVALID" });
    }

    clock += 60_000;
    await codes.resend(challengeId, ["login"]);
    clock += 60_000;
    // maxSends = 3: the first email and two resends
    await assert.rejects(codes.resend(challengeId, ["login"]), { code: "OTP_RESEND_UNAVAILABLE" });
    await codes.verify(challengeId, mailbox.codeFor(), ["login"]);
  });

  it("resend keeps the wrong attempts already made", async () => {
    const { challengeId } = await codes.issue(request());
    const wrong = mailbox.codeFor() === "000000" ? "111111" : "000000";
    await assert.rejects(codes.verify(challengeId, wrong, ["login"]), { code: "OTP_INVALID" });
    clock += 60_000;
    await codes.resend(challengeId, ["login"]);
    const next = mailbox.codeFor() === "000000" ? "111111" : "000000";
    await assert.rejects(codes.verify(challengeId, next, ["login"]), { code: "OTP_INVALID", attemptsLeft: 1 });
  });

  it("a decoy looks the same but is never emailed and no code ever works", async () => {
    const real = await codes.issue(request({ email: "real@hotel.test" }));
    const decoy = await codes.issue(request({ email: "nobody@hotel.test", userId: null, decoy: true }));
    assert.equal(mailbox.sent.length, 1, "only the real one is emailed");
    assert.deepEqual(Object.keys(decoy).sort(), Object.keys(real).sort());
    assert.equal(decoy.sentTo, "no***@hotel.test");
    for (const guess of ["000000", "123456", mailbox.codeFor()]) {
      await assert.rejects(codes.verify(decoy.challengeId, guess, ["login"]));
    }
    clock += 60_000;
    await codes.resend(decoy.challengeId, ["login"]);
    assert.equal(mailbox.sent.length, 1, "a decoy resend sends nothing either");
  });

  it("an address gets at most maxPerHour codes, decoys and resends included", async () => {
    for (let i = 0; i < 4; i++) await codes.issue(request());
    const last = await codes.issue(request({ decoy: true, userId: null }));
    await assert.rejects(codes.issue(request({ email: "OWNER@hotel.test" })), { code: "OTP_HOURLY_LIMIT" });
    clock += 60_000;
    await assert.rejects(codes.resend(last.challengeId, ["login"]), { code: "OTP_HOURLY_LIMIT" });
    // another address is not affected
    await codes.issue(request({ email: "other@hotel.test" }));
    // an hour later it works again
    for (const id of store.rows.keys()) store.age(id, 3_600_000);
    await codes.issue(request());
  });

  it("a failed email leaves nothing behind and answers OTP_SEND_FAILED", async () => {
    mailbox.failing = true;
    await assert.rejects(codes.issue(request()), { code: "OTP_SEND_FAILED", status: 503 });
    assert.equal(store.rows.size, 0);
  });

  it("mask hides most of the address", () => {
    assert.equal(LoginCodeService.mask("owner@hotel.com"), "ow***@hotel.com");
    assert.equal(LoginCodeService.mask("ab@x.com"), "a***@x.com");
    assert.equal(LoginCodeService.mask("a@x.com"), "a***@x.com");
    assert.equal(LoginCodeService.mask("not-an-email"), "***");
  });

  it("codes are 6 digits, zero-padded", () => {
    for (let i = 0; i < 200; i++) assert.match(LoginCodeService.generateCode(), /^\d{6}$/);
  });
});
