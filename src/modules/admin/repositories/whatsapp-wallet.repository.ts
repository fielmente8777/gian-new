import mongoose, { Types } from "mongoose";

import type {
  AdjustWalletInput,
  AdjustWalletResult,
  WalletAdjustment,
  WalletHistoryLine,
  WhatsappWallet,
  WhatsappWalletAccount,
  WhatsappWalletStore,
} from "../types/whatsapp-wallet.types.js";

export const WALLET_ADJUSTMENTS_COLLECTION = "whatsapp_wallet_adjustments";

interface AccountDoc {
  _id: Types.ObjectId;
  ndid: string;
  hid: string;
  isConnected?: boolean;
  phoneNumberInfo?: { id?: string; displayPhoneNumber?: string; display_phone_number?: string };
  wallet?: Partial<WhatsappWallet>;
}

interface AdjustmentDoc extends Omit<WalletAdjustment, "id"> {
  _id: Types.ObjectId;
}

interface PaymentDoc {
  ndid: string;
  phoneNumberId: string;
  amount: number;
  status: string;
  paidAt: Date | null;
}

const MAX_TIME_MS = 10_000;
const PROJECTION = { ndid: 1, hid: 1, isConnected: 1, phoneNumberInfo: 1, wallet: 1 } as const;

/** rupees with paise, never the float noise gian's $inc leaves (994.2499999999995) */
const rupees = (n: number) => Math.round(n * 100) / 100 + 0;

/**
 * gian's WhatsApp wallets (`hotelwhatsappaccounts`) and gian-new's record of staff changes.
 *
 * A change: claim the key (unique index) → one guarded update of the wallet → mark the claim
 * done with the balances. A second request with the same key gets the first one's answer. A
 * removal can't take the balance below zero (the filter checks it in the same update).
 */
export class WhatsappWalletRepository implements WhatsappWalletStore {
  private get wallets() {
    return mongoose.connection.collection<AccountDoc>("hotelwhatsappaccounts");
  }

  private get changes() {
    return mongoose.connection.collection<AdjustmentDoc>(WALLET_ADJUSTMENTS_COLLECTION);
  }

  private get payments() {
    return mongoose.connection.collection<PaymentDoc>("whatsapppayments");
  }

  async ensureIndexes(): Promise<void> {
    await this.changes.createIndex({ key: 1 }, { unique: true });
    await this.changes.createIndex({ ndid: 1, at: -1 });
  }

  async accounts(ndids: readonly string[] | null, limit: number): Promise<WhatsappWalletAccount[]> {
    const docs = await this.wallets
      .find(ndids ? { ndid: { $in: [...ndids] } } : {}, { projection: PROJECTION })
      .sort({ "wallet.balance": 1, _id: 1 })
      .limit(limit)
      .maxTimeMS(MAX_TIME_MS)
      .toArray();
    return docs.map((d) => WhatsappWalletRepository.account(d));
  }

  async accountsOf(ndid: string): Promise<WhatsappWalletAccount[]> {
    const docs = await this.wallets
      .find({ ndid }, { projection: PROJECTION })
      .sort({ hid: 1, _id: 1 })
      .limit(50)
      .maxTimeMS(MAX_TIME_MS)
      .toArray();
    return docs.map((d) => WhatsappWalletRepository.account(d));
  }

  async history(ndid: string, limit: number): Promise<WalletHistoryLine[]> {
    const accounts = await this.accountsOf(ndid);
    const phoneOf = new Map(accounts.map((a) => [a.phoneNumberId, a]));
    const [changes, paid] = await Promise.all([
      this.changes.find({ ndid, state: "done" }).sort({ at: -1 }).limit(limit).maxTimeMS(MAX_TIME_MS).toArray(),
      this.payments
        .find({ ndid, status: "paid" })
        .sort({ paidAt: -1 })
        .limit(limit)
        .maxTimeMS(MAX_TIME_MS)
        .toArray(),
    ]);
    const lines: WalletHistoryLine[] = [
      ...changes.map((c) => ({
        kind: "staff" as const,
        at: c.at,
        accountId: c.accountId,
        phone: c.phone,
        amount: c.direction === "add" ? c.amount : -c.amount,
        balanceAfter: c.balanceAfter,
        reason: c.reason,
        by: c.by.email,
        via: c.via,
      })),
      ...paid.map((p) => {
        const account = phoneOf.get(p.phoneNumberId);
        return {
          kind: "payment" as const,
          at: p.paidAt ?? new Date(0),
          accountId: account?.accountId ?? null,
          phone: account?.phone ?? null,
          amount: rupees(p.amount),
          balanceAfter: null,
          reason: "Paid online",
          by: null,
          via: "online" as const,
        };
      }),
    ];
    return lines.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, limit);
  }

  async adjust(input: AdjustWalletInput): Promise<AdjustWalletResult> {
    if (!Types.ObjectId.isValid(input.accountId)) return { status: "no_account" };
    const _id = new Types.ObjectId(input.accountId);
    const account = await this.wallets.findOne({ _id, ndid: input.ndid }, { projection: PROJECTION });
    if (!account) return { status: "no_account" };

    const amount = rupees(input.amount);
    const claim: AdjustmentDoc = {
      _id: new Types.ObjectId(),
      key: input.key,
      ndid: input.ndid,
      hid: account.hid,
      accountId: input.accountId,
      phone: WhatsappWalletRepository.phone(account),
      direction: input.direction,
      amount,
      reason: input.reason,
      balanceBefore: null,
      balanceAfter: null,
      state: "pending",
      by: input.by,
      via: input.via,
      at: new Date(),
    };
    try {
      await this.changes.insertOne(claim);
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
      return this.replay(input, amount);
    }

    const delta = input.direction === "add" ? amount : -amount;
    const after = await this.wallets.findOneAndUpdate(
      {
        _id,
        ndid: input.ndid,
        // compared in paise, so "remove all ₹994.25" works on a stored 994.2499999999995
        ...(input.direction === "remove"
          ? { $expr: { $gte: [{ $round: [{ $ifNull: ["$wallet.balance", 0] }, 2] }, amount] } }
          : {}),
      },
      WhatsappWalletRepository.change(delta, input.direction === "add"),
      { returnDocument: "after", projection: { wallet: 1 } },
    );
    if (!after) {
      await this.changes.deleteOne({ _id: claim._id });
      const now = await this.wallets.findOne({ _id }, { projection: { wallet: 1 } });
      if (!now) return { status: "no_account" };
      return { status: "not_enough", balance: rupees(now.wallet?.balance ?? 0) };
    }

    const balanceAfter = rupees(after.wallet?.balance ?? 0);
    const balanceBefore = rupees(balanceAfter - delta);
    await this.changes.updateOne({ _id: claim._id }, { $set: { state: "done", balanceBefore, balanceAfter } });
    return {
      status: "applied",
      adjustment: WhatsappWalletRepository.adjustment({ ...claim, state: "done", balanceBefore, balanceAfter }),
    };
  }

  /** the key was taken: the same change again gets its answer, anything else is refused */
  private async replay(input: AdjustWalletInput, amount: number): Promise<AdjustWalletResult> {
    const earlier = await this.changes.findOne({ key: input.key });
    if (!earlier) return { status: "busy" };
    const same =
      earlier.ndid === input.ndid &&
      earlier.accountId === input.accountId &&
      earlier.direction === input.direction &&
      earlier.amount === amount;
    if (!same) return { status: "key_reused" };
    if (earlier.state !== "done") return { status: "busy" };
    return { status: "replayed", adjustment: WhatsappWalletRepository.adjustment(earlier) };
  }

  /**
   * One pipeline update: rounds to paise, and fills in a wallet gian never created (5 live numbers
   * had none) with gian's defaults. totalLoaded follows the change too, so a removal that undoes
   * a mistaken add leaves the lifetime total as it was; it never goes below zero.
   */
  private static change(delta: number, isAdd: boolean) {
    const field = (name: string, fallback: unknown) => ({ $ifNull: [`$wallet.${name}`, fallback] });
    return [
      {
        $set: {
          // "+ 0" turns the -0 that rounding a tiny negative gives into 0
          "wallet.balance": { $add: [{ $round: [{ $add: [field("balance", 0), delta] }, 2] }, 0] },
          "wallet.totalLoaded": { $add: [{ $round: [{ $max: [0, { $add: [field("totalLoaded", 0), delta] }] }, 2] }, 0] },
          "wallet.totalUsed": field("totalUsed", 0),
          "wallet.currency": field("currency", "INR"),
          "wallet.lowBalanceThreshold": field("lowBalanceThreshold", 200),
          "wallet.lastRechargeAt": isAdd ? "$$NOW" : field("lastRechargeAt", null),
        },
      },
    ];
  }

  private static phone(doc: AccountDoc): string | null {
    return doc.phoneNumberInfo?.displayPhoneNumber ?? doc.phoneNumberInfo?.display_phone_number ?? null;
  }

  private static account(doc: AccountDoc): WhatsappWalletAccount {
    const w = doc.wallet ?? {};
    return {
      accountId: String(doc._id),
      ndid: doc.ndid,
      hid: doc.hid,
      phoneNumberId: doc.phoneNumberInfo?.id ?? null,
      phone: WhatsappWalletRepository.phone(doc),
      connected: doc.isConnected !== false,
      wallet: {
        balance: rupees(w.balance ?? 0),
        totalLoaded: rupees(w.totalLoaded ?? 0),
        totalUsed: rupees(w.totalUsed ?? 0),
        currency: w.currency ?? "INR",
        lowBalanceThreshold: w.lowBalanceThreshold ?? 200,
        lastRechargeAt: w.lastRechargeAt ?? null,
      },
    };
  }

  private static adjustment(doc: AdjustmentDoc): WalletAdjustment {
    const { _id, ...rest } = doc;
    return { id: String(_id), ...rest };
  }
}
