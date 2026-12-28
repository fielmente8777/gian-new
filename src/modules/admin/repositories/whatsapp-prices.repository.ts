import mongoose from "mongoose";

import type { PriceTable, PriceUsageRow, WhatsappPricesStore } from "../types/whatsapp-prices.types.js";

export const WHATSAPP_PRICES_COLLECTION = "whatsapp_prices";
const DOC_ID = "default";
/** the last changes kept on the document, newest last */
const HISTORY_KEEP = 50;
const MAX_TIME_MS = 15_000;

interface PricesDoc {
  _id: string;
  client?: Partial<PriceTable>;
  meta?: Partial<PriceTable>;
  updatedAt?: Date;
  updatedBy?: string;
  history?: { at: Date; by: string; client: PriceTable; meta: PriceTable }[];
}

/**
 * The price sheet (`whatsapp_prices`, read by gian) and the month's billable messages
 * (gian's `whatsappusages`, read only).
 */
export class WhatsappPricesRepository implements WhatsappPricesStore {
  private get prices() {
    return mongoose.connection.collection<PricesDoc>(WHATSAPP_PRICES_COLLECTION);
  }

  private get usages() {
    return mongoose.connection.collection("whatsappusages");
  }

  async read() {
    const doc = await this.prices.findOne({ _id: DOC_ID }, { projection: { history: 0 }, maxTimeMS: MAX_TIME_MS });
    if (!doc) return null;
    return { client: doc.client ?? {}, meta: doc.meta ?? {}, updatedAt: doc.updatedAt ?? null, updatedBy: doc.updatedBy ?? null };
  }

  async save(client: PriceTable, meta: PriceTable, by: string): Promise<void> {
    const at = new Date();
    await this.prices.updateOne(
      { _id: DOC_ID },
      {
        $set: { client, meta, updatedAt: at, updatedBy: by },
        $push: { history: { $each: [{ at, by, client, meta }], $slice: -HISTORY_KEEP } },
      },
      { upsert: true },
    );
  }

  async usage(month: string, ndids: string[] | null): Promise<PriceUsageRow[]> {
    const rows = await this.usages
      .aggregate<{ _id: { ndid: string; category: string }; messages: number; charged: number; metaCost: number }>(
        [
          { $match: { month, billable: true, refunded: { $ne: true }, ...(ndids ? { ndid: { $in: ndids } } : {}) } },
          {
            $group: {
              _id: { ndid: "$ndid", category: "$category" },
              messages: { $sum: 1 },
              charged: { $sum: { $ifNull: ["$cost", 0] } },
              // rows from before 2026-12-24 were charged Meta's rate, so their cost is Meta's cost
              metaCost: { $sum: { $ifNull: ["$metaCost", { $ifNull: ["$cost", 0] }] } },
            },
          },
        ],
        { maxTimeMS: MAX_TIME_MS },
      )
      .toArray();
    return rows.map((r) => ({ ndid: r._id.ndid, category: r._id.category, messages: r.messages, charged: r.charged, metaCost: r.metaCost }));
  }
}
