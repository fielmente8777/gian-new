import mongoose from "mongoose";

import type { AccountLink, LinkQuery, LinkStore, SyncState } from "../types/google-ads.types.js";

type LinkDocument = AccountLink & { updatedAt?: Date };

/**
 * google_ads_links (owned by gian-new): which client property each Google Ads account belongs
 * to. The unique index on customerId is the rule "one account, one client": nothing can put the
 * same account in two hotels' dashboards.
 */
export class LinksRepository implements LinkStore {
  private get collection() {
    return mongoose.connection.collection<LinkDocument>("google_ads_links");
  }

  async find(customerId: string): Promise<AccountLink | null> {
    const doc = await this.collection.findOne({ customerId }, { projection: { _id: 0 } });
    return doc ? LinksRepository.view(doc) : null;
  }

  async list(query: LinkQuery = {}): Promise<AccountLink[]> {
    const filter: Record<string, unknown> = {};
    if (query.ndid) filter.ndid = query.ndid;
    if (query.customerIds) filter.customerId = { $in: query.customerIds };
    if (query.connectionId) filter.connectionId = query.connectionId;
    const search = query.search?.trim();
    if (search) {
      const words = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ name: words }, { customerId: { $regex: `^${search.replace(/\D/g, "") || "x"}` } }];
    }
    const docs = await this.collection
      .find(filter, { projection: { _id: 0 } })
      .sort({ name: 1 })
      .limit(2_000)
      .toArray();
    return docs.map(LinksRepository.view);
  }

  async save(link: Omit<AccountLink, "lastSync" | "lastSyncedAt" | "leadKey">): Promise<AccountLink> {
    const doc = await this.collection.findOneAndUpdate(
      { customerId: link.customerId },
      {
        $set: { ...link, updatedAt: new Date() },
        $setOnInsert: { lastSync: null, lastSyncedAt: null, leadKey: null },
      },
      { upsert: true, returnDocument: "after", projection: { _id: 0 } },
    );
    if (!doc) throw new Error("google_ads_links save returned nothing");
    return LinksRepository.view(doc);
  }

  async remove(customerId: string): Promise<AccountLink | null> {
    const doc = await this.collection.findOneAndDelete({ customerId }, { projection: { _id: 0 } });
    return doc ? LinksRepository.view(doc) : null;
  }

  async setSync(customerId: string, state: SyncState, succeeded: boolean): Promise<void> {
    await this.collection.updateOne(
      { customerId },
      { $set: { lastSync: state, ...(succeeded ? { lastSyncedAt: state.at } : {}), updatedAt: new Date() } },
    );
  }

  async setRoute(customerId: string, connectionId: string, loginCustomerId: string): Promise<void> {
    await this.collection.updateOne({ customerId }, { $set: { connectionId, loginCustomerId, updatedAt: new Date() } });
  }

  async setLeadKey(customerId: string, leadKey: string): Promise<void> {
    // only the first key is kept: lead forms already sending it must keep working
    await this.collection.updateOne({ customerId, leadKey: null }, { $set: { leadKey, updatedAt: new Date() } });
  }

  async page(afterCustomerId: string | null, limit: number): Promise<AccountLink[]> {
    const docs = await this.collection
      .find(afterCustomerId ? { customerId: { $gt: afterCustomerId } } : {}, { projection: { _id: 0 } })
      .sort({ customerId: 1 })
      .limit(limit)
      .toArray();
    return docs.map(LinksRepository.view);
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex({ customerId: 1 }, { unique: true, name: "customer_unique" });
    await this.collection.createIndex({ ndid: 1 });
    await this.collection.createIndex({ connectionId: 1 });
    await this.collection.createIndex({ leadKey: 1 }, { sparse: true });
  }

  private static view(doc: LinkDocument): AccountLink {
    return {
      customerId: doc.customerId,
      ndid: doc.ndid,
      hid: doc.hid,
      connectionId: doc.connectionId,
      loginCustomerId: doc.loginCustomerId ?? doc.customerId,
      name: doc.name ?? null,
      currency: doc.currency ?? null,
      timeZone: doc.timeZone ?? null,
      source: doc.source ?? "agency",
      linkedBy: doc.linkedBy ?? { type: "system", id: null, email: null },
      linkedAt: doc.linkedAt,
      lastSync: doc.lastSync ?? null,
      lastSyncedAt: doc.lastSyncedAt ?? null,
      leadKey: doc.leadKey ?? null,
    };
  }
}
