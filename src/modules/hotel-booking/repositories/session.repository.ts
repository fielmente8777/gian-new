import mongoose from "mongoose";

import type { BookingState, ChatMessage } from "../types/booking-state.types.js";

/** Messages kept per chat (the window shows them after a reload; the AI reads the last few). */
export const MAX_MESSAGES = 40;

/** One guest's booking chat at one hotel. `id` is the SHA-256 of the guest's session token. */
export interface StoredSession {
  id: string;
  ndid: string;
  hid: string;
  state: BookingState;
  messages: ChatMessage[];
  /** set while a message is being answered, so two messages never run at once */
  lockedUntil: Date | null;
  createdAt: Date;
  updatedAt: Date;
  /** deleted by MongoDB after this (TTL) */
  expiresAt: Date;
}

export interface SessionStore {
  create(session: StoredSession): Promise<void>;
  find(id: string): Promise<StoredSession | null>;
  /** Locks the session until `until` when it is free; null when it is busy or not this hotel's. */
  claim(id: string, ndid: string, hid: string, now: Date, until: Date): Promise<StoredSession | null>;
  /** Saves the state, adds the messages (keeping the last MAX_MESSAGES) and unlocks. */
  save(id: string, state: BookingState, messages: ChatMessage[], now: Date, expiresAt: Date): Promise<void>;
  release(id: string): Promise<void>;
  /** Counts one answered message against a daily limit; false when the limit is reached. */
  countTurn(key: string, limit: number, expiresAt: Date): Promise<boolean>;
}

const SESSIONS = "hotel_booking_sessions";
const USAGE = "hotel_booking_usage";

type SessionDoc = Omit<StoredSession, "id"> & { _id: string };
type UsageDoc = { _id: string; count: number; expiresAt: Date };

/** The module's own collections in gian-new's database. */
export class SessionRepository implements SessionStore {
  private sessions() {
    return mongoose.connection.collection<SessionDoc>(SESSIONS);
  }

  private usage() {
    return mongoose.connection.collection<UsageDoc>(USAGE);
  }

  async ensureIndexes(): Promise<void> {
    await this.sessions().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await this.usage().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  }

  async create(session: StoredSession): Promise<void> {
    const { id, ...rest } = session;
    await this.sessions().insertOne({ _id: id, ...rest });
  }

  async find(id: string): Promise<StoredSession | null> {
    return SessionRepository.toSession(await this.sessions().findOne({ _id: id }));
  }

  async claim(id: string, ndid: string, hid: string, now: Date, until: Date): Promise<StoredSession | null> {
    const doc = await this.sessions().findOneAndUpdate(
      { _id: id, ndid, hid, $or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }] },
      { $set: { lockedUntil: until } },
      { returnDocument: "after" },
    );
    return SessionRepository.toSession(doc);
  }

  async save(id: string, state: BookingState, messages: ChatMessage[], now: Date, expiresAt: Date): Promise<void> {
    await this.sessions().updateOne(
      { _id: id },
      {
        $set: { state, updatedAt: now, expiresAt, lockedUntil: null },
        $push: { messages: { $each: messages, $slice: -MAX_MESSAGES } },
      },
    );
  }

  async release(id: string): Promise<void> {
    await this.sessions().updateOne({ _id: id }, { $set: { lockedUntil: null } });
  }

  async countTurn(key: string, limit: number, expiresAt: Date): Promise<boolean> {
    try {
      // only matches below the limit; at the limit the upsert collides with the existing _id
      await this.usage().updateOne({ _id: key, count: { $lt: limit } }, { $inc: { count: 1 }, $setOnInsert: { expiresAt } }, { upsert: true });
      return true;
    } catch (err) {
      if ((err as { code?: number }).code === 11000) return false;
      throw err;
    }
  }

  private static toSession(doc: SessionDoc | null): StoredSession | null {
    if (!doc) return null;
    const { _id, ...rest } = doc;
    return { id: _id, ...rest };
  }
}

/** In memory, for tests. Same rules as the MongoDB store. */
export class MemorySessionStore implements SessionStore {
  readonly sessions = new Map<string, StoredSession>();
  readonly usage = new Map<string, number>();

  async create(session: StoredSession): Promise<void> {
    if (this.sessions.has(session.id)) throw new Error("duplicate session");
    this.sessions.set(session.id, structuredClone(session));
  }

  async find(id: string): Promise<StoredSession | null> {
    const s = this.sessions.get(id);
    return s ? structuredClone(s) : null;
  }

  async claim(id: string, ndid: string, hid: string, now: Date, until: Date): Promise<StoredSession | null> {
    const s = this.sessions.get(id);
    if (!s || s.ndid !== ndid || s.hid !== hid || (s.lockedUntil && s.lockedUntil >= now)) return null;
    s.lockedUntil = until;
    return structuredClone(s);
  }

  async save(id: string, state: BookingState, messages: ChatMessage[], now: Date, expiresAt: Date): Promise<void> {
    const s = this.sessions.get(id);
    if (!s) return;
    s.state = structuredClone(state);
    s.messages = [...s.messages, ...structuredClone(messages)].slice(-MAX_MESSAGES);
    s.updatedAt = now;
    s.expiresAt = expiresAt;
    s.lockedUntil = null;
  }

  async release(id: string): Promise<void> {
    const s = this.sessions.get(id);
    if (s) s.lockedUntil = null;
  }

  async countTurn(key: string, limit: number): Promise<boolean> {
    const n = this.usage.get(key) ?? 0;
    if (n >= limit) return false;
    this.usage.set(key, n + 1);
    return true;
  }
}
