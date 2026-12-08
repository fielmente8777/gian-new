import mongoose from "mongoose";

import type { ClientProductKey } from "../constants/client-products.js";

export const CLIENT_PRODUCTS_COLLECTION = "client_products";

/** What staff recorded about one client. */
export interface ClientProductsRecord {
  ndid: string;
  products: ClientProductKey[];
  note: string;
  updatedAt: Date | null;
  updatedBy: string | null;
}

export interface ClientProductsStore {
  find(ndids: string[]): Promise<ClientProductsRecord[]>;
  save(ndid: string, products: ClientProductKey[], note: string, by: string, at: Date): Promise<ClientProductsRecord>;
}

/**
 * `client_products` ({ ndid, products: [key], note, updatedAt, updatedBy }), owned by gian-new and
 * read by nothing else: the Products screen is a record for Eazotel, it switches nothing.
 */
export class ClientProductsRepository implements ClientProductsStore {
  private get col() {
    return mongoose.connection.collection(CLIENT_PRODUCTS_COLLECTION);
  }

  async ensureIndexes(): Promise<void> {
    await this.col.createIndex({ ndid: 1 }, { unique: true });
  }

  async find(ndids: string[]): Promise<ClientProductsRecord[]> {
    if (!ndids.length) return [];
    const docs = await this.col.find({ ndid: { $in: ndids } }, { projection: { _id: 0 } }).toArray();
    return docs.map((d) => ({
      ndid: String(d.ndid),
      products: Array.isArray(d.products) ? (d.products.filter((p) => typeof p === "string") as ClientProductKey[]) : [],
      note: typeof d.note === "string" ? d.note : "",
      updatedAt: (d.updatedAt as Date | undefined) ?? null,
      updatedBy: typeof d.updatedBy === "string" ? d.updatedBy : null,
    }));
  }

  async save(ndid: string, products: ClientProductKey[], note: string, by: string, at: Date): Promise<ClientProductsRecord> {
    await this.col.updateOne({ ndid }, { $set: { products, note, updatedAt: at, updatedBy: by } }, { upsert: true });
    return { ndid, products, note, updatedAt: at, updatedBy: by };
  }
}

/** For tests. */
export class MemoryClientProducts implements ClientProductsStore {
  rows = new Map<string, ClientProductsRecord>();

  async find(ndids: string[]): Promise<ClientProductsRecord[]> {
    return ndids.flatMap((n) => (this.rows.has(n) ? [this.rows.get(n)!] : []));
  }

  async save(ndid: string, products: ClientProductKey[], note: string, by: string, at: Date): Promise<ClientProductsRecord> {
    const row = { ndid, products, note, updatedAt: at, updatedBy: by };
    this.rows.set(ndid, row);
    return row;
  }
}
