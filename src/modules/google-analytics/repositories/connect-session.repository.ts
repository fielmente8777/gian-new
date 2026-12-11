import { createHash, randomBytes } from "node:crypto";

import mongoose from "mongoose";

import type { ConnectSessionStore, ConnectStart, PropertyKey } from "../types/google-analytics.types.js";

interface SessionDocument extends ConnectStart {
  _id: string;
  /** set once Google sent the person back; null while we wait */
  email: string | null;
  expiresAt: Date;
}

/**
 * google_connect_sessions: Google sign-ins started in the dashboard, and who finished one lately.
 * Google's `state` is a random one-time token (only its hash is stored), so the callback can't be
 * faked to attach a Google account to someone else's hotel. Rows expire by themselves (TTL).
 */
export class ConnectSessionRepository implements ConnectSessionStore {
  private get collection() {
    return mongoose.connection.collection<SessionDocument>("google_connect_sessions");
  }

  async start(session: ConnectStart, ttlMs: number): Promise<string> {
    const state = randomBytes(24).toString("base64url");
    await this.collection.insertOne({
      ...session,
      _id: ConnectSessionRepository.hash(`state:${state}`),
      email: null,
      expiresAt: new Date(Date.now() + ttlMs),
    });
    return state;
  }

  async take(state: string): Promise<ConnectStart | null> {
    const doc = await this.collection.findOneAndDelete({
      _id: ConnectSessionRepository.hash(`state:${state}`),
      expiresAt: { $gt: new Date() },
    });
    return doc ? { ndid: doc.ndid, hid: doc.hid, userId: doc.userId, origin: doc.origin } : null;
  }

  async signedIn(session: ConnectStart, email: string, ttlMs: number): Promise<void> {
    await this.collection.updateOne(
      { _id: ConnectSessionRepository.idOf(session, session.userId) },
      { $set: { ...session, email, expiresAt: new Date(Date.now() + ttlMs) } },
      { upsert: true },
    );
  }

  async signedInEmail(key: PropertyKey, userId: string): Promise<string | null> {
    const doc = await this.collection.findOne({
      _id: ConnectSessionRepository.idOf(key, userId),
      expiresAt: { $gt: new Date() },
    });
    return doc?.email ?? null;
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  }

  private static idOf({ ndid, hid }: PropertyKey, userId: string): string {
    return ConnectSessionRepository.hash(`signed-in:${JSON.stringify([ndid, hid, userId])}`);
  }

  private static hash(text: string): string {
    return createHash("sha256").update(text).digest("base64url");
  }
}
