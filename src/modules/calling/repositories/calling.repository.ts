import mongoose from "mongoose";

import type { BalanceReading, CallingStore, CallingUser } from "../types/calling.types.js";

/**
 * Reads gian's Exotel data. gian asks Exotel for each account's balance every hour and saves a
 * reading in `exotel_balance_snapshots` (kept 14 days); `exotels` is the connection.
 */
export class CallingRepository implements CallingStore {
  private collection(name: string) {
    return mongoose.connection.collection(name);
  }

  async user(email: string): Promise<CallingUser | null> {
    return (await this.collection("Zucks_users").findOne(
      { emailId: email },
      { projection: { isActive: 1, isAdmin: 1, accessScope: 1, assigned_location: 1 } },
    )) as CallingUser | null;
  }

  async connected(ndid: string): Promise<boolean> {
    return (await this.collection("exotels").countDocuments({ ndid }, { limit: 1 })) > 0;
  }

  async readings(ndid: string, since: Date): Promise<BalanceReading[]> {
    const rows = await this.collection("exotel_balance_snapshots")
      .find({ ndid, at: { $gte: since } }, { projection: { amount: 1, at: 1 } })
      .sort({ at: 1 })
      .toArray();
    return rows.map((r) => ({ amount: Number(r.amount) || 0, at: new Date(r.at) }));
  }
}
