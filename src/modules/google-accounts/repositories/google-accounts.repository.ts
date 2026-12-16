import { createHash, randomBytes } from "node:crypto";

import mongoose from "mongoose";

import type { ConnectSession, DriveRecord, GoogleAccountsStore } from "../types/google-accounts.types.js";

interface SessionDoc extends ConnectSession {
  _id: string;
  expiresAt: Date;
}

/**
 * Mongo, on the documents gian made (same names and fields, so gian's screens and Drive imports
 * keep reading them):
 *   gmailconnections            one mailbox per property: { ndid, hid, email, encryptedRefreshToken, status }
 *   integrations                one row per property, flag `gmail`
 *   googledriveintegrations     one Drive per client: { ndid, isConnected, encryptedRefreshToken, ... }
 * and its own:
 *   google_account_connect_sessions   sign-ins in progress (state stored hashed, deleted on use or expiry)
 */
export class GoogleAccountsRepository implements GoogleAccountsStore {
  private get sessions() {
    return mongoose.connection.collection<SessionDoc>("google_account_connect_sessions");
  }

  private col(name: string) {
    return mongoose.connection.collection<Record<string, unknown>>(name);
  }

  async ensureIndexes(): Promise<void> {
    await this.sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  }

  async startConnect(session: ConnectSession, ttlMs: number): Promise<string> {
    const state = randomBytes(24).toString("base64url");
    await this.sessions.insertOne({
      _id: GoogleAccountsRepository.hash(state),
      ...session,
      expiresAt: new Date(Date.now() + ttlMs),
    });
    return state;
  }

  async takeConnect(state: string): Promise<ConnectSession | null> {
    const doc = await this.sessions.findOneAndDelete({
      _id: GoogleAccountsRepository.hash(state),
      expiresAt: { $gt: new Date() },
    });
    if (!doc) return null;
    return { product: doc.product, ndid: doc.ndid, hid: doc.hid, userId: doc.userId, origin: doc.origin };
  }

  async saveGmail(ndid: string, hid: string, email: string, sealedToken: string): Promise<void> {
    const now = new Date();
    await this.col("gmailconnections").updateOne(
      { ndid, hid },
      {
        $set: {
          email,
          encryptedRefreshToken: sealedToken,
          status: "connected",
          lastSyncTime: null,
          lastHistoryId: null,
          updatedAt: now,
        },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true },
    );
    await this.col("integrations").updateOne(
      { ndid, hid },
      { $set: { gmail: true }, $setOnInsert: { ndid, hid } },
      { upsert: true },
    );
  }

  async drive(ndid: string): Promise<DriveRecord | null> {
    const doc = await this.col("googledriveintegrations").findOne(
      { ndid },
      { projection: { isConnected: 1, googleEmail: 1, connectedAt: 1, lastError: 1, encryptedRefreshToken: 1 } },
    );
    if (!doc) return null;
    const sealedToken =
      typeof doc.encryptedRefreshToken === "string" && doc.encryptedRefreshToken ? doc.encryptedRefreshToken : null;
    return {
      connected: doc.isConnected === true && sealedToken !== null,
      email: typeof doc.googleEmail === "string" ? doc.googleEmail : null,
      connectedAt: doc.connectedAt instanceof Date ? doc.connectedAt : null,
      lastError: typeof doc.lastError === "string" && doc.lastError ? doc.lastError : null,
      sealedToken,
    };
  }

  async saveDrive(ndid: string, email: string | null, sealedToken: string, scopes: string[]): Promise<void> {
    const now = new Date();
    await this.col("googledriveintegrations").updateOne(
      { ndid },
      {
        $set: {
          isConnected: true,
          encryptedRefreshToken: sealedToken,
          scopes,
          googleEmail: email,
          connectedAt: now,
          updatedAt: now,
        },
        // gian refreshes the access token from the new refresh token on first use
        $unset: {
          encryptedAccessToken: "",
          tokenExpiry: "",
          lastError: "",
          pendingStateHash: "",
          pendingStateExpiresAt: "",
        },
        $setOnInsert: { ndid, createdAt: now },
      },
      { upsert: true },
    );
  }

  async clearDrive(ndid: string): Promise<string | null> {
    const before = await this.col("googledriveintegrations").findOneAndUpdate(
      { ndid },
      {
        $set: { isConnected: false, updatedAt: new Date() },
        $unset: {
          encryptedRefreshToken: "",
          encryptedAccessToken: "",
          tokenExpiry: "",
          scopes: "",
          googleEmail: "",
          connectedAt: "",
          pendingStateHash: "",
          pendingStateExpiresAt: "",
          lastError: "",
        },
      },
      { projection: { encryptedRefreshToken: 1 } },
    );
    const sealed = before?.encryptedRefreshToken;
    return typeof sealed === "string" && sealed ? sealed : null;
  }

  private static hash(state: string): string {
    return createHash("sha256").update(state).digest("hex");
  }
}
