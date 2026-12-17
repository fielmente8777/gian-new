import mongoose from "mongoose";

import { isAllHotels } from "../domain/scope.js";
import type { QuoteRequest } from "../types/engine.types.js";

export interface StoredQuote {
  tokenHash: string;
  ndid: string;
  hid: string;
  request: QuoteRequest;
  total: number;
  expiresAt: Date;
}

export interface StoredCode {
  /** purpose + ndid + phone digits */
  key: string;
  codeHash: string;
  email: string;
  name: string | null;
  attempts: number;
  sentAt: Date;
  /** codes sent in the current hour, to cap emails per number */
  sendsThisHour: number;
  hourStartedAt: Date;
  expiresAt: Date;
}

export interface StoredSession {
  tokenHash: string;
  ndid: string;
  phoneDigits: string;
  phone: string;
  name: string | null;
  email: string | null;
  expiresAt: Date;
}

export interface EnquiryRow {
  ndid: string;
  hId: string;
  Name: string;
  EmailId: string;
  Number: string;
  Adults: string;
  Kids: string;
  Rooms: string;
  Checkin: string;
  Checkout: string;
  City: string;
  Message: string;
  createdAt: Date;
  source: "booking-engine";
}

/** gian-new's own booking-engine collections, plus nexon's Query_Clients for enquiries. */
export interface EngineStore {
  saveQuote(q: StoredQuote): Promise<void>;
  quote(tokenHash: string): Promise<StoredQuote | null>;
  code(key: string): Promise<StoredCode | null>;
  saveCode(c: StoredCode): Promise<void>;
  codeAttempt(key: string): Promise<void>;
  dropCode(key: string): Promise<void>;
  saveSession(s: StoredSession): Promise<void>;
  session(tokenHash: string): Promise<StoredSession | null>;
  /** a guest who registered (name, email) for their mobile number */
  guest(ndid: string, phoneDigits: string): Promise<{ name: string; email: string } | null>;
  saveGuest(ndid: string, phoneDigits: string, guest: { name: string; email: string; phone: string; marketing: boolean }): Promise<void>;
  /** the email on this number's latest booking at the hotel (to send a login code to) */
  emailForPhone(ndid: string, phoneDigits: string): Promise<{ email: string; name: string } | null>;
  addEnquiry(row: EnquiryRow): Promise<string>;
}

export class EngineStoreRepository implements EngineStore {
  private col(name: string) {
    return mongoose.connection.collection(name);
  }

  /** TTL indexes: quotes, codes and sessions delete themselves when they expire. */
  async ensureIndexes(): Promise<void> {
    await this.col("booking_engine_quotes").createIndex({ tokenHash: 1 }, { unique: true });
    await this.col("booking_engine_quotes").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await this.col("booking_engine_codes").createIndex({ key: 1 }, { unique: true });
    await this.col("booking_engine_codes").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 3600 });
    await this.col("booking_engine_sessions").createIndex({ tokenHash: 1 }, { unique: true });
    await this.col("booking_engine_sessions").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await this.col("booking_engine_guests").createIndex({ ndid: 1, phoneDigits: 1 }, { unique: true });
  }

  async saveQuote(q: StoredQuote): Promise<void> {
    await this.col("booking_engine_quotes").insertOne({ ...q });
  }

  async quote(tokenHash: string): Promise<StoredQuote | null> {
    return (await this.col("booking_engine_quotes").findOne({ tokenHash })) as unknown as StoredQuote | null;
  }

  async code(key: string): Promise<StoredCode | null> {
    return (await this.col("booking_engine_codes").findOne({ key })) as unknown as StoredCode | null;
  }

  async saveCode(c: StoredCode): Promise<void> {
    await this.col("booking_engine_codes").replaceOne({ key: c.key }, { ...c }, { upsert: true });
  }

  async codeAttempt(key: string): Promise<void> {
    await this.col("booking_engine_codes").updateOne({ key }, { $inc: { attempts: 1 } });
  }

  async dropCode(key: string): Promise<void> {
    await this.col("booking_engine_codes").deleteOne({ key });
  }

  async saveSession(s: StoredSession): Promise<void> {
    await this.col("booking_engine_sessions").insertOne({ ...s });
  }

  async session(tokenHash: string): Promise<StoredSession | null> {
    return (await this.col("booking_engine_sessions").findOne({ tokenHash })) as unknown as StoredSession | null;
  }

  async guest(ndid: string, phoneDigits: string) {
    const g = await this.col("booking_engine_guests").findOne({ ndid, phoneDigits });
    return g ? { name: String(g.name ?? ""), email: String(g.email ?? "") } : null;
  }

  async saveGuest(ndid: string, phoneDigits: string, guest: { name: string; email: string; phone: string; marketing: boolean }) {
    await this.col("booking_engine_guests").updateOne(
      { ndid, phoneDigits },
      { $set: { ...guest, updatedAt: new Date() }, $setOnInsert: { createdAt: new Date() } },
      { upsert: true },
    );
  }

  async emailForPhone(ndid: string, phoneDigits: string) {
    const b = await this.col("Bookings").findOne(
      { ...(isAllHotels(ndid) ? {} : { ndid }), "engine.phoneDigits": phoneDigits },
      { sort: { _id: -1 }, projection: { "guestInfo.EmailId": 1, "guestInfo.guestName": 1 } },
    );
    const email = b?.guestInfo?.EmailId;
    return typeof email === "string" && email ? { email, name: String(b?.guestInfo?.guestName ?? "") } : null;
  }

  async addEnquiry(row: EnquiryRow): Promise<string> {
    const r = await this.col("Query_Clients").insertOne({ ...row });
    return r.insertedId.toString();
  }
}
