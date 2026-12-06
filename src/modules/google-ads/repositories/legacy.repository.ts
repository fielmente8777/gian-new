import mongoose from "mongoose";

/** A Google sign-in saved by gian's old connect flow (googleadslogins), grouped by Google login. */
export interface LegacyLogin {
  googleAccountId: string;
  googleEmail: string | null;
  /** the hotels it was connected from, with gian's switch */
  hotels: { ndid: string; connected: boolean; updatedAt: Date | null }[];
}

export interface LegacyStore {
  /** Sets the "Google Ads" card of the hotel's Integrations page (gian's integrations collection). */
  setIntegrationFlag(ndid: string, hid: string, on: boolean, lastSyncTime?: Date): Promise<void>;
  logins(): Promise<LegacyLogin[]>;
  /** gian's newest stored refresh token of this Google login (plain text there), to import it once */
  loginToken(googleAccountId: string): Promise<string | null>;
  /** gian's switch off for this Google login in this hotel, so gian's old sync stops using it */
  turnOffLogin(googleAccountId: string, ndid: string): Promise<number>;
}

/**
 * The parts of gian's collections this module touches:
 *  - integrations.googleAdsInsight: the Integrations page's "Google Ads" switch per property;
 *  - googleadslogins: sign-ins saved by gian's old connect flow, imported once and switched off.
 */
export class LegacyRepository implements LegacyStore {
  private get integrations() {
    return mongoose.connection.collection("integrations");
  }

  private get gianLogins() {
    return mongoose.connection.collection("googleadslogins");
  }

  async setIntegrationFlag(ndid: string, hid: string, on: boolean, lastSyncTime?: Date): Promise<void> {
    const value = { status: on, ...(lastSyncTime ? { lastSyncTime } : {}) };
    // gian reads the card by { ndid, hid }; the data is per client, so every property of it shows the same
    await this.integrations.updateOne({ ndid, hid }, { $set: { googleAdsInsight: value } }, { upsert: true });
    if (lastSyncTime) {
      await this.integrations.updateMany(
        { ndid, "googleAdsInsight.status": true },
        { $set: { "googleAdsInsight.lastSyncTime": lastSyncTime } },
      );
    }
    if (!on) await this.integrations.updateMany({ ndid }, { $set: { "googleAdsInsight.status": false } });
  }

  async logins(): Promise<LegacyLogin[]> {
    const docs = await this.gianLogins
      .find({}, { projection: { refreshToken: 0 } })
      .sort({ updatedAt: -1 })
      .limit(1_000)
      .toArray();
    const byLogin = new Map<string, LegacyLogin>();
    for (const d of docs) {
      const id = String(d.googleAccountId ?? "");
      if (!id) continue;
      const login = byLogin.get(id) ?? {
        googleAccountId: id,
        googleEmail: (d.googleEmail as string) ?? null,
        hotels: [],
      };
      login.hotels.push({
        ndid: String(d.ndid),
        connected: d.isConnected !== false,
        updatedAt: (d.updatedAt as Date) ?? null,
      });
      byLogin.set(id, login);
    }
    return [...byLogin.values()];
  }

  async loginToken(googleAccountId: string): Promise<string | null> {
    const doc = await this.gianLogins.findOne(
      { googleAccountId, refreshToken: { $type: "string", $ne: "" } },
      { sort: { updatedAt: -1 }, projection: { refreshToken: 1 } },
    );
    return (doc?.refreshToken as string | undefined) ?? null;
  }

  async turnOffLogin(googleAccountId: string, ndid: string): Promise<number> {
    const res = await this.gianLogins.updateMany(
      { googleAccountId, ndid },
      { $set: { isConnected: false, updatedAt: new Date() } },
    );
    return res.modifiedCount;
  }
}
