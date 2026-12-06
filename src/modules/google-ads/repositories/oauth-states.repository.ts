import { createHash, randomBytes } from "node:crypto";

import mongoose from "mongoose";

import type { OAuthState, OAuthStateStore } from "../types/google-ads.types.js";

interface StateDocument extends OAuthState {
  _id: string;
  expiresAt: Date;
}

/**
 * google_ads_oauth_states: a sign-in started here and waiting for Google's redirect. The `state`
 * sent to Google is a random token; only its hash is stored, it can be used once, and it expires
 * (TTL index). So the callback can't be faked to attach a Google login to someone else's hotel,
 * which the old base64 state of gian allowed.
 */
export class OAuthStatesRepository implements OAuthStateStore {
  private get collection() {
    return mongoose.connection.collection<StateDocument>("google_ads_oauth_states");
  }

  async create(state: OAuthState, ttlMs: number): Promise<string> {
    const token = randomBytes(24).toString("base64url");
    await this.collection.insertOne({
      ...state,
      _id: OAuthStatesRepository.hash(token),
      expiresAt: new Date(Date.now() + ttlMs),
    });
    return token;
  }

  async take(token: string): Promise<OAuthState | null> {
    if (!token || token.length > 100) return null;
    const doc = await this.collection.findOneAndDelete({
      _id: OAuthStatesRepository.hash(token),
      expiresAt: { $gt: new Date() },
    });
    if (!doc) return null;
    return { kind: doc.kind, ndid: doc.ndid, hid: doc.hid, actor: doc.actor, returnTo: doc.returnTo };
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  }

  private static hash(token: string): string {
    return createHash("sha256").update(token).digest("base64url");
  }
}
