import mongoose from "mongoose";

import { NoWhatsappWalletError, NotEnoughWhatsappBalanceError } from "../errors/trade-directory.errors.js";

interface AccountDoc {
  ndid: string;
  hid: string;
  wallet?: { balance?: number; totalUsed?: number };
}

interface LedgerDoc {
  key: string;
  ndid: string;
  hid: string;
  /** negative = taken, positive = given back */
  amount: number;
  reason: string;
  at: Date;
}

const rupees = (n: number) => Math.round(n * 100) / 100;

/**
 * The property's WhatsApp wallet (gian's `hotelwhatsappaccounts.wallet`, plain rupees), which
 * already pays for its own WhatsApp messages. Trade Directory WhatsApp sends from Eazotel's
 * number are paid from it too, at the same Meta rate, so the hotel sees one price and one balance.
 *
 * Charged when a campaign is accepted, the unsent part given back at the end (like credits).
 * Every movement has a unique key in `trade_whatsapp_wallet_ledger`, so a retried charge or
 * refund never happens twice; the deduction itself is one guarded $inc (never below zero).
 */
export class WhatsappWallet {
  private get accounts() {
    return mongoose.connection.collection<AccountDoc>("hotelwhatsappaccounts");
  }

  private get ledger() {
    return mongoose.connection.collection<LedgerDoc>("trade_whatsapp_wallet_ledger");
  }

  async ensureIndexes(): Promise<void> {
    await this.ledger.createIndex({ key: 1 }, { unique: true });
    await this.ledger.createIndex({ ndid: 1, at: -1 });
  }

  /** Rupees left, or null when the property has no WhatsApp account (so no wallet). */
  async balance(ndid: string, hid: string): Promise<number | null> {
    const doc = await this.accounts.findOne({ ndid, hid }, { projection: { wallet: 1 } });
    return doc ? rupees(doc.wallet?.balance ?? 0) : null;
  }

  async charge(ndid: string, hid: string, amount: number, key: string, reason: string): Promise<void> {
    const value = rupees(amount);
    if (value <= 0) return;
    if (!(await this.record({ key, ndid, hid, amount: -value, reason }))) return; // already charged
    const res = await this.accounts.updateOne(
      { ndid, hid, "wallet.balance": { $gte: value } },
      { $inc: { "wallet.balance": -value, "wallet.totalUsed": value } },
    );
    if (res.modifiedCount === 1) return;
    await this.ledger.deleteOne({ key });
    const balance = await this.balance(ndid, hid);
    if (balance === null) throw new NoWhatsappWalletError();
    throw new NotEnoughWhatsappBalanceError(value, balance);
  }

  async refund(ndid: string, hid: string, amount: number, key: string, reason: string): Promise<void> {
    const value = rupees(amount);
    if (value <= 0) return;
    if (!(await this.record({ key, ndid, hid, amount: value, reason }))) return; // already refunded
    await this.accounts.updateOne({ ndid, hid }, { $inc: { "wallet.balance": value, "wallet.totalUsed": -value } });
  }

  /** false when this key was used before */
  private async record(row: Omit<LedgerDoc, "at">): Promise<boolean> {
    try {
      await this.ledger.insertOne({ ...row, at: new Date() });
      return true;
    } catch (err) {
      if ((err as { code?: number }).code === 11000) return false;
      throw err;
    }
  }
}
