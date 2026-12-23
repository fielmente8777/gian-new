/**
 * The WhatsApp balance staff can add to or take from. The wallet itself is gian's
 * (`hotelwhatsappaccounts.wallet`, plain rupees, one per WhatsApp number); gian takes from it for
 * every billable message and refuses to send when it can't pay. Staff changes are recorded in
 * gian-new's own `whatsapp_wallet_adjustments`, one row per change with a unique key, so a
 * double click or a retried request changes the balance once.
 */

export type WalletDirection = "add" | "remove";

/** where the change was made: the admin console, or the hotel dashboard while switched into the client */
export type WalletChannel = "console" | "dashboard";

export interface WhatsappWallet {
  balance: number;
  totalLoaded: number;
  totalUsed: number;
  currency: string;
  lowBalanceThreshold: number;
  lastRechargeAt: Date | null;
}

/** One WhatsApp number of a client, with its wallet. */
export interface WhatsappWalletAccount {
  /** hotelwhatsappaccounts _id: what a change names */
  accountId: string;
  ndid: string;
  hid: string;
  phoneNumberId: string | null;
  phone: string | null;
  connected: boolean;
  wallet: WhatsappWallet;
}

export interface WalletAdjustment {
  id: string;
  key: string;
  ndid: string;
  hid: string;
  accountId: string;
  phone: string | null;
  direction: WalletDirection;
  amount: number;
  reason: string;
  balanceBefore: number | null;
  balanceAfter: number | null;
  /** pending: claimed, balance not changed yet (or the server stopped in between) */
  state: "pending" | "done";
  by: { id: string; email: string };
  via: WalletChannel;
  at: Date;
}

/** A line of a number's history: a staff change, or a recharge the hotel paid online. */
export interface WalletHistoryLine {
  kind: "staff" | "payment";
  at: Date;
  accountId: string | null;
  phone: string | null;
  /** positive = added, negative = taken */
  amount: number;
  balanceAfter: number | null;
  reason: string | null;
  by: string | null;
  via: WalletChannel | "online";
}

export interface AdjustWalletInput {
  key: string;
  ndid: string;
  accountId: string;
  direction: WalletDirection;
  amount: number;
  reason: string;
  by: { id: string; email: string };
  via: WalletChannel;
}

export type AdjustWalletResult =
  | { status: "applied" | "replayed"; adjustment: WalletAdjustment }
  /** the key is being applied right now by another request */
  | { status: "busy" }
  /** the key was used before for a different change */
  | { status: "key_reused" }
  | { status: "no_account" }
  | { status: "not_enough"; balance: number };

export interface WhatsappWalletStore {
  /** every number, lowest balance first; null = every client */
  accounts(ndids: readonly string[] | null, limit: number): Promise<WhatsappWalletAccount[]>;
  accountsOf(ndid: string): Promise<WhatsappWalletAccount[]>;
  /** staff changes and paid recharges of a client, newest first */
  history(ndid: string, limit: number): Promise<WalletHistoryLine[]>;
  adjust(input: AdjustWalletInput): Promise<AdjustWalletResult>;
}
