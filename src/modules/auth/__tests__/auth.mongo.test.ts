import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose, { Types } from "mongoose";

import { LoginChallengeModel } from "../models/login-challenge.model.js";
import { RefreshTokenModel } from "../models/refresh-token.model.js";
import { LoginChallengeRepository } from "../repositories/login-challenge.repository.js";
import { RefreshTokenRepository } from "../repositories/refresh-token.repository.js";
import type { NewLoginChallenge } from "../types/auth.types.js";

// The auth repositories against a real MongoDB, for what the in-memory fakes can't prove:
// the conditional updates that make a code work once, the TTL and hourly-count fields, and
// the sessions aggregation.
//
// Needs a local mongod (a standalone one is enough):
//   mongod --port 27098 --bind_ip 127.0.0.1 --dbpath <empty folder>
//   AUTH_TEST_MONGO_URI="mongodb://127.0.0.1:27098" npm test
// Skipped when the variable is not set. Refuses anything that isn't localhost, and works in a
// new database named auth_test_<random> that it drops afterwards.

const URI = process.env.AUTH_TEST_MONGO_URI;
const isLocal = (uri: string) => {
  try {
    const hosts = new URL(uri.replace(/^mongodb(\+srv)?:/, "http:")).host.split(",");
    return hosts.every((h) => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(h));
  } catch {
    return false;
  }
};
const skip = !URI ? "AUTH_TEST_MONGO_URI not set" : !isLocal(URI) ? "AUTH_TEST_MONGO_URI is not localhost" : false;

const challenge = (overrides: Partial<NewLoginChallenge> = {}): NewLoginChallenge => {
  const now = new Date();
  return {
    id: randomUUID(),
    purpose: "login",
    method: "password",
    userId: new Types.ObjectId().toString(),
    email: "owner@hotel.test",
    decoy: false,
    staff: false,
    googleSub: null,
    signup: null,
    codeHash: "hash-1",
    lastSentAt: now,
    expiresAt: new Date(now.getTime() + 300_000),
    ip: "10.0.0.1",
    ...overrides,
  };
};

describe("auth repositories on MongoDB", { skip }, () => {
  const challenges = new LoginChallengeRepository();
  const refreshTokens = new RefreshTokenRepository();
  const dbName = `auth_test_${randomUUID().slice(0, 8)}`;

  before(async () => {
    await mongoose.connect(URI!, { dbName, serverSelectionTimeoutMS: 5000 });
    await challenges.ensureIndexes();
    await refreshTokens.ensureIndexes();
  });
  after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  beforeEach(async () => {
    await LoginChallengeModel.deleteMany({});
    await RefreshTokenModel.deleteMany({});
  });

  describe("LoginChallengeRepository", () => {
    it("round-trips a sign-up challenge, with purgeAt an hour after sending (TTL index)", async () => {
      const c = challenge({
        purpose: "register",
        userId: null,
        signup: { name: "New", phone: null, passwordHash: "bcrypt", legacyHash: "sha", googleSub: null },
      });
      await challenges.create(c);
      const found = await challenges.find(c.id);
      assert.deepEqual(found?.signup, c.signup);
      assert.equal(found?.userId, null);
      assert.equal(found?.attempts, 0);
      assert.equal(found?.sends, 1);
      const raw = await LoginChallengeModel.findOne({ challengeId: c.id }).lean();
      assert.equal(raw!.purgeAt.getTime(), c.lastSentAt.getTime() + 3_600_000);
      const indexes = await LoginChallengeModel.collection.indexes();
      assert.ok(
        indexes.some((i) => i.key.purgeAt === 1 && i.expireAfterSeconds === 0),
        "TTL index on purgeAt",
      );
      assert.ok(
        indexes.some((i) => i.key.challengeId === 1 && i.unique),
        "unique challengeId",
      );
    });

    it("recordAttempt stops at the limit, even with requests at the same moment", async () => {
      const c = challenge();
      await challenges.create(c);
      const results = await Promise.all(Array.from({ length: 10 }, () => challenges.recordAttempt(c.id, 3)));
      assert.equal(results.filter(Boolean).length, 3);
      assert.equal((await challenges.find(c.id))?.attempts, 3);
    });

    it("consume works once, even with requests at the same moment", async () => {
      const c = challenge();
      await challenges.create(c);
      const results = await Promise.all(Array.from({ length: 5 }, () => challenges.consume(c.id, new Date())));
      assert.equal(results.filter(Boolean).length, 1);
      assert.equal(await challenges.recordAttempt(c.id, 5), false, "a used challenge takes no attempts");
    });

    it("replaceCode respects the wait, the send cap, expiry and use", async () => {
      const sentAt = new Date(Date.now() - 120_000);
      const c = challenge({ lastSentAt: sentAt, expiresAt: new Date(Date.now() + 180_000) });
      await challenges.create(c);
      const now = new Date();
      const next = { codeHash: "hash-2", lastSentAt: now, expiresAt: new Date(now.getTime() + 300_000) };

      const tooEarly = new Date(sentAt.getTime() - 1);
      assert.equal(await challenges.replaceCode(c.id, next, tooEarly, 4, now), false, "not before the wait");
      assert.equal(await challenges.replaceCode(c.id, next, now, 4, now), true);
      const found = await challenges.find(c.id);
      assert.equal(found?.codeHash, "hash-2");
      assert.equal(found?.sends, 2);
      assert.equal(await challenges.replaceCode(c.id, next, now, 2, now), false, "send cap reached");

      const expired = challenge({ expiresAt: new Date(Date.now() - 1) });
      await challenges.create(expired);
      assert.equal(await challenges.replaceCode(expired.id, next, now, 4, now), false, "expired");

      const used = challenge();
      await challenges.create(used);
      await challenges.consume(used.id, now);
      assert.equal(await challenges.replaceCode(used.id, next, now, 4, now), false, "used");
    });

    it("sendsSince sums the sends of the address's recent challenges (aggregation)", async () => {
      const a = challenge();
      const b = challenge();
      await challenges.create(a);
      await challenges.create(b);
      await challenges.create(challenge({ email: "other@hotel.test" }));
      await LoginChallengeModel.updateOne({ challengeId: b.id }, { $set: { sends: 3 } });
      // older than the window: not counted
      await LoginChallengeModel.collection.insertOne({
        ...(await LoginChallengeModel.findOne({ challengeId: a.id }).lean())!,
        _id: new Types.ObjectId(),
        challengeId: randomUUID(),
        createdAt: new Date(Date.now() - 2 * 3_600_000),
      });
      const since = new Date(Date.now() - 3_600_000);
      assert.equal(await challenges.sendsSince("owner@hotel.test", since), 4);
      assert.equal(await challenges.sendsSince("nobody@hotel.test", since), 0);
    });

    it("delete removes it", async () => {
      const c = challenge();
      await challenges.create(c);
      await challenges.delete(c.id);
      assert.equal(await challenges.find(c.id), null);
    });
  });

  describe("RefreshTokenRepository sessions", () => {
    const userId = new Types.ObjectId().toString();
    const day = 86_400_000;

    const token = async (familyId: string, extra: Record<string, unknown> = {}) => {
      const tokenHash = randomUUID();
      await refreshTokens.create({
        tokenHash,
        familyId,
        userId,
        audience: "eazotel-app",
        staff: false,
        expiresAt: new Date(Date.now() + 30 * day),
        ...extra,
      });
      return tokenHash;
    };

    it("listActive: one row per live login, newest activity first, with the latest device details", async () => {
      // a phone that refreshed twice: the latest token says where it was last used
      const phone = randomUUID();
      const t1 = await token(phone, { platform: "android", deviceId: "pixel", ip: "1.1.1.1" });
      await refreshTokens.markRotated(t1, "x");
      await new Promise((r) => setTimeout(r, 15));
      await token(phone, { platform: "android", deviceId: "pixel", ip: "2.2.2.2" });

      // a laptop, newer
      await new Promise((r) => setTimeout(r, 15));
      const laptop = randomUUID();
      await token(laptop, { platform: "web", userAgent: "Edge" });

      // logged out, expired, other audience, other user: none of these are listed
      const gone = randomUUID();
      await token(gone);
      await refreshTokens.revokeFamily(gone, "logout");
      await token(randomUUID(), { expiresAt: new Date(Date.now() - 1000) });
      await token(randomUUID(), { audience: "eazotel-admin" });
      await refreshTokens.create({
        tokenHash: randomUUID(),
        familyId: randomUUID(),
        userId: new Types.ObjectId().toString(),
        audience: "eazotel-app",
        staff: false,
        expiresAt: new Date(Date.now() + day),
      });

      const sessions = await refreshTokens.listActive(userId, "eazotel-app", new Date(), 50);
      assert.deepEqual(
        sessions.map((s) => s.sessionId),
        [laptop, phone],
      );
      const [, phoneRow] = sessions;
      assert.equal(phoneRow!.ip, "2.2.2.2", "details of the latest token");
      assert.equal(phoneRow!.platform, "android");
      assert.equal(phoneRow!.deviceId, "pixel");
      assert.ok(phoneRow!.startedAt < phoneRow!.lastActiveAt, "started at the login, active at the refresh");
      assert.equal(sessions[0]!.userAgent, "Edge");
      assert.equal((await refreshTokens.listActive(userId, "eazotel-app", new Date(), 1)).length, 1, "limit");
    });

    it("listActive uses the { userId, revokedAt } index", async () => {
      await token(randomUUID());
      const plan = await RefreshTokenModel.collection
        .aggregate([{ $match: { userId: new Types.ObjectId(userId), audience: "eazotel-app" } }])
        .explain("queryPlanner");
      assert.match(JSON.stringify(plan), /userId_1_revokedAt_1/);
    });

    it("revokeFamilyOfUser ends only the owner's session", async () => {
      const family = randomUUID();
      await token(family);
      const stranger = new Types.ObjectId().toString();
      assert.equal(await refreshTokens.revokeFamilyOfUser(family, stranger, "session_ended"), false);
      assert.equal(await refreshTokens.revokeFamilyOfUser(family, userId, "session_ended"), true);
      assert.equal(await refreshTokens.revokeFamilyOfUser(family, userId, "session_ended"), false, "already ended");
      assert.deepEqual(await refreshTokens.listActive(userId, "eazotel-app", new Date(), 50), []);
    });
  });
});
