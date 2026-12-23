import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose, { Types } from "mongoose";

import { WALLET_ADJUSTMENTS_COLLECTION, WhatsappWalletRepository } from "../repositories/whatsapp-wallet.repository.js";
import type { AdjustWalletInput } from "../types/whatsapp-wallet.types.js";

// The real updates of WhatsappWalletRepository on a throwaway local MongoDB (never a shared one):
//   TEST_MONGO_URI="mongodb://127.0.0.1:27099" npm test
const URI = process.env.TEST_MONGO_URI;
const skip = !URI
  ? "TEST_MONGO_URI not set"
  : !/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(URI)
    ? "TEST_MONGO_URI is not localhost"
    : false;

describe("WhatsApp wallet repository on MongoDB", { skip }, () => {
  const repo = new WhatsappWalletRepository();
  const accounts = () => mongoose.connection.collection("hotelwhatsappaccounts");
  const withWallet = new Types.ObjectId();
  const noWallet = new Types.ObjectId();
  let n = 0;
  const input = (over: Partial<AdjustWalletInput>): AdjustWalletInput => ({
    key: `mongo-key-${(n += 1)}-0000`,
    ndid: "corbett",
    accountId: String(withWallet),
    direction: "add",
    amount: 100,
    reason: "test",
    by: { id: "a1", email: "tech@eazotel.com" },
    via: "console",
    ...over,
  });
  const wallet = async (id: Types.ObjectId) => (await accounts().findOne({ _id: id }))?.wallet;

  before(async () => {
    await mongoose.connect(URI!, { dbName: `wa_wallet_${Date.now()}`, serverSelectionTimeoutMS: 5000 });
    await repo.ensureIndexes();
  });
  after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  beforeEach(async () => {
    await accounts().deleteMany({});
    await mongoose.connection.collection(WALLET_ADJUSTMENTS_COLLECTION).deleteMany({});
    await accounts().insertMany([
      {
        _id: withWallet,
        ndid: "corbett",
        hid: "26723586",
        phoneNumberInfo: { id: "pn1", displayPhoneNumber: "+91 90000 00001" },
        // gian's $inc leaves float noise like this
        wallet: { balance: 994.2499999999995, totalLoaded: 1000, totalUsed: 5.750000000000007, lowBalanceThreshold: 200 },
      },
      { _id: noWallet, ndid: "corbett", hid: "26723587", phoneNumberInfo: { id: "pn2", displayPhoneNumber: "+91 90000 00002" } },
    ]);
  });

  it("adds in paise, keeps gian's other wallet fields and stamps the recharge time", async () => {
    const res = await repo.adjust(input({ amount: 0.1 }));
    assert.equal(res.status, "applied");
    if (res.status !== "applied") return;
    assert.equal(res.adjustment.balanceBefore, 994.25);
    assert.equal(res.adjustment.balanceAfter, 994.35);
    const w = await wallet(withWallet);
    assert.equal(w?.balance, 994.35);
    assert.equal(w?.totalLoaded, 1000.1);
    assert.equal(w?.totalUsed, 5.750000000000007);
    assert.ok(w?.lastRechargeAt instanceof Date);
  });

  it("taking all of a noisy balance works, one paisa more is refused", async () => {
    const tooMuch = await repo.adjust(input({ direction: "remove", amount: 994.26 }));
    assert.deepEqual(tooMuch, { status: "not_enough", balance: 994.25 });
    assert.equal(await mongoose.connection.collection(WALLET_ADJUSTMENTS_COLLECTION).countDocuments(), 0);

    const all = await repo.adjust(input({ direction: "remove", amount: 994.25 }));
    assert.equal(all.status, "applied");
    assert.equal((await wallet(withWallet))?.balance, 0);
    assert.equal((await wallet(withWallet))?.totalLoaded, 5.75);
  });

  it("gives a number without a wallet gian's defaults", async () => {
    const res = await repo.adjust(input({ accountId: String(noWallet), amount: 500 }));
    assert.equal(res.status, "applied");
    const w = await wallet(noWallet);
    assert.deepEqual(
      { balance: w?.balance, totalLoaded: w?.totalLoaded, totalUsed: w?.totalUsed, currency: w?.currency, low: w?.lowBalanceThreshold },
      { balance: 500, totalLoaded: 500, totalUsed: 0, currency: "INR", low: 200 },
    );
    assert.equal((await repo.adjust(input({ accountId: String(noWallet), direction: "remove", amount: 501 }))).status, "not_enough");
  });

  it("a key applies once, even when sent twice at the same moment", async () => {
    const one = input({ amount: 10 });
    const results = await Promise.all([repo.adjust(one), repo.adjust(one), repo.adjust(one)]);
    assert.equal(results.filter((r) => r.status === "applied").length, 1);
    assert.ok(results.every((r) => ["applied", "replayed", "busy"].includes(r.status)));
    assert.equal((await wallet(withWallet))?.balance, 1004.25);
    assert.equal((await repo.adjust({ ...one, amount: 11 })).status, "key_reused");
  });

  it("another client's number is not found", async () => {
    assert.equal((await repo.adjust(input({ ndid: "midori" }))).status, "no_account");
    assert.equal((await repo.adjust(input({ accountId: "nope" }))).status, "no_account");
  });

  it("lists lowest balance first and shows history newest first", async () => {
    await repo.adjust(input({ amount: 5 }));
    await repo.adjust(input({ direction: "remove", amount: 2 }));
    const list = await repo.accounts(["corbett"], 10);
    assert.deepEqual(list.map((a) => a.accountId), [String(noWallet), String(withWallet)]);
    assert.equal(list[1]!.wallet.balance, 997.25);
    const history = await repo.history("corbett", 10);
    assert.deepEqual(history.map((h) => h.amount), [-2, 5]);
  });
});
