import mongoose from "mongoose";

import type { CountBy, LeadCounts, LeadStatsStore, PropertyScope, Window } from "../types/analytics.types.js";

// a plain query or pipeline stage, as the MongoDB driver takes it
type Document = Record<string, unknown>;

/**
 * Reads gian's `ContactUs` (every lead: website, Meta, WhatsApp, Eazbot, calls…) and
 * `whatsapp-conversations`. Read-only: gian writes both.
 *
 * - A lead's time is `Created_at`, stored as a Date or as text by older code, so it is converted
 *   in the query, and a value that is not a date counts as no date (never an error).
 * - Leads held while the hotel's services were stopped (`heldAt`) are never counted: the hotel
 *   does not see them until they are released (client-services rule).
 */
export class LeadStatsRepository implements LeadStatsStore {
  private get leads() {
    return mongoose.connection.collection("ContactUs");
  }

  private static base({ ndid, hid }: PropertyScope): Document {
    return { ndid, hId: hid, heldAt: { $exists: false } };
  }

  private static createdIn(window: Window): Document[] {
    return [
      { $addFields: { _created: { $convert: { input: "$Created_at", to: "date", onError: null, onNull: null } } } },
      { $match: { _created: { $gte: window.start, $lte: window.end } } },
    ];
  }

  async counts(scope: PropertyScope, window: Window | null, convertedStages: readonly string[]): Promise<LeadCounts> {
    const pipeline: Document[] = [
      { $match: LeadStatsRepository.base(scope) },
      ...(window ? LeadStatsRepository.createdIn(window) : []),
      { $project: { source: "$created_from", stage: { $toLower: { $ifNull: ["$status", ""] } } } },
      {
        $facet: {
          total: [{ $count: "n" }],
          converted: [{ $match: { stage: { $in: [...convertedStages] } } }, { $count: "n" }],
          bySource: [{ $group: { _id: "$source", count: { $sum: 1 } } }, { $sort: { count: -1 } }],
          byStage: [{ $group: { _id: "$stage", count: { $sum: 1 } } }, { $sort: { count: -1 } }],
        },
      },
    ];
    const [result] = await this.leads.aggregate(pipeline).toArray();
    const group = (rows: { _id: unknown; count: number }[] = []): CountBy[] =>
      rows.map((r) => ({ key: r._id === null || r._id === undefined || r._id === "" ? null : String(r._id), count: r.count }));
    return {
      total: result?.total?.[0]?.n ?? 0,
      converted: result?.converted?.[0]?.n ?? 0,
      bySource: group(result?.bySource),
      byStage: group(result?.byStage),
    };
  }

  async countCreatedIn(scope: PropertyScope, window: Window): Promise<number> {
    const [result] = await this.leads
      .aggregate([{ $match: LeadStatsRepository.base(scope) }, ...LeadStatsRepository.createdIn(window), { $count: "n" }])
      .toArray();
    return result?.n ?? 0;
  }

  async whatsappConversations({ ndid, hid }: PropertyScope): Promise<number> {
    return mongoose.connection.collection("whatsapp-conversations").countDocuments({ ndid, hid });
  }
}
