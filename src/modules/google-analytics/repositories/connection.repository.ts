import mongoose from "mongoose";

import type { AnalyticsConnection, ConnectionStore, PropertyKey } from "../types/google-analytics.types.js";

/** nexon wrote { hid, email, property_id }; gian-new adds ndid, because a hid can repeat across accounts. */
interface ConnectionDocument {
  hid: string;
  email?: string | null;
  property_id?: string | null;
  ndid?: string;
}

/**
 * google_analytics, shared with nexon until nexon is switched off (gian's monthly report still
 * reads it through nexon), so its fields keep nexon's names. A row without ndid is nexon's: the
 * service checks that the hid is one of the account's own before asking for it.
 */
export class ConnectionRepository implements ConnectionStore {
  private get collection() {
    return mongoose.connection.collection<ConnectionDocument>("google_analytics");
  }

  async find(key: PropertyKey): Promise<AnalyticsConnection | null> {
    // the account's own row before one without an account
    const doc = await this.collection.findOne(ConnectionRepository.filter(key), { sort: { ndid: -1 } });
    return doc?.email && doc.property_id ? { email: doc.email, propertyId: String(doc.property_id) } : null;
  }

  async save(key: PropertyKey, { email, propertyId }: AnalyticsConnection): Promise<void> {
    const set = { ...key, email, property_id: propertyId };
    // nexon's row is taken over, so nexon and gian-new never disagree
    const updated = await this.collection.updateOne(ConnectionRepository.filter(key), { $set: set });
    if (updated.matchedCount === 0) await this.collection.updateOne({ ...key }, { $set: set }, { upsert: true });
  }

  async remove(key: PropertyKey): Promise<void> {
    await this.collection.deleteMany(ConnectionRepository.filter(key));
  }

  private static filter({ ndid, hid }: PropertyKey) {
    return { hid, $or: [{ ndid }, { ndid: { $exists: false } }] };
  }
}
