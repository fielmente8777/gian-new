import type { CreditCatalogueStore, WalletStore } from "../../ai-credits/index.js";

/** The smallest credit amount (gian: 2 decimals), the least a request needs. */
export const MIN_AI_CREDITS = 0.01;

export interface AiAccess {
  paused: boolean;
  reason: "insufficient_credits" | "wallet_suspended" | null;
  availableCredits: number;
  requiredCredits: number;
  chargingEnabled: boolean;
}

/**
 * Can this account use AI right now (gian's getAiAccess)? Paused when charging is on and the
 * wallet is suspended or has no credits left. Charging off in the admin console: never paused.
 * Read on every call, so a recharge turns AI back on at once.
 */
export class AiAccessService {
  constructor(
    private readonly wallets: Pick<WalletStore, "find">,
    private readonly catalogue: Pick<CreditCatalogueStore, "getSettings">,
  ) {}

  async access(ndid: string): Promise<AiAccess> {
    const [wallet, settings] = await Promise.all([this.wallets.find(ndid), this.catalogue.getSettings()]);
    const availableCredits = wallet.exists ? wallet.available : 0;
    const chargingEnabled = settings.enabled === true;
    const reason: AiAccess["reason"] = !chargingEnabled
      ? null
      : wallet.status === "suspended"
        ? "wallet_suspended"
        : availableCredits < MIN_AI_CREDITS
          ? "insufficient_credits"
          : null;
    return { paused: reason !== null, reason, availableCredits, requiredCredits: MIN_AI_CREDITS, chargingEnabled };
  }
}
