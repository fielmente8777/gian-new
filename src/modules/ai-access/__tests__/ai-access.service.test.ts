import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CreditSettings, WalletView } from "../../ai-credits/index.js";
import { AiAccessService } from "../services/ai-access.service.js";

const wallet = (extra: Partial<WalletView>): WalletView =>
  ({ ndid: "lake", exists: true, available: 50, status: "active", ...extra }) as WalletView;
const access = (w: WalletView, enabled: boolean) =>
  new AiAccessService({ find: async () => w }, { getSettings: async () => ({ enabled }) as CreditSettings }).access("lake");

describe("AiAccessService", () => {
  it("is on with credits left", async () => {
    assert.deepEqual(await access(wallet({}), true), {
      paused: false,
      reason: null,
      availableCredits: 50,
      requiredCredits: 0.01,
      chargingEnabled: true,
    });
  });

  it("pauses an empty or suspended wallet while charging is on", async () => {
    assert.equal((await access(wallet({ available: 0 }), true)).reason, "insufficient_credits");
    assert.equal((await access(wallet({ exists: false }), true)).reason, "insufficient_credits");
    assert.equal((await access(wallet({ status: "suspended" }), true)).reason, "wallet_suspended");
  });

  it("never pauses while charging is off", async () => {
    assert.equal((await access(wallet({ available: 0, status: "suspended" }), false)).paused, false);
  });
});
