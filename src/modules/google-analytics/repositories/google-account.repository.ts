import mongoose from "mongoose";

import type { GoogleAccountStore } from "../types/google-analytics.types.js";

interface AccountDocument {
  email: string;
  refresh_token?: string | null;
  access_token?: string | null;
  token_expiry?: string | null;
}

/**
 * users: nexon's Google Analytics sign-ins, by Google email. The same collection and fields, so
 * no hotel has to connect again and nexon keeps working until it is switched off. gian-new reads
 * only the refresh token and keeps access tokens in memory.
 */
export class GoogleAccountRepository implements GoogleAccountStore {
  private get collection() {
    return mongoose.connection.collection<AccountDocument>("users");
  }

  async refreshToken(email: string): Promise<string | null> {
    const doc = await this.collection.findOne(
      { email, refresh_token: { $type: "string", $ne: "" } },
      { projection: { refresh_token: 1 } },
    );
    return doc?.refresh_token ?? null;
  }

  async save(email: string, refreshToken: string): Promise<void> {
    // an empty expiry makes nexon fetch its own access token from the new sign-in
    const set = { email, refresh_token: refreshToken, access_token: null, token_expiry: null };
    // every row of the email: nexon reads whichever comes first
    const updated = await this.collection.updateMany({ email }, { $set: set });
    if (updated.matchedCount === 0) await this.collection.updateOne({ email }, { $set: set }, { upsert: true });
  }
}
