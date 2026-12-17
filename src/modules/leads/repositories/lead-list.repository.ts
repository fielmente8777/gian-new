import mongoose from "mongoose";

import { LeadMapper } from "../mappers/lead.mapper.js";
import type { LeadFilters, LeadStore, LeadView } from "../types/lead-list.types.js";
import { LeadQueryBuilder } from "./lead-query.builder.js";

/** Reads gian's `ContactUs` (the leads). Read-only for now: gian still writes leads. */
export class LeadListRepository implements LeadStore {
  private get leads() {
    return mongoose.connection.collection("ContactUs");
  }

  async list(filters: LeadFilters, page: number, limit: number): Promise<{ items: LeadView[]; total: number }> {
    const pipeline = LeadQueryBuilder.pipeline(filters);
    const [rows, count] = await Promise.all([
      this.leads.aggregate([...pipeline, { $skip: (page - 1) * limit }, { $limit: limit }], { allowDiskUse: true }).toArray(),
      this.leads.aggregate([...pipeline.filter((stage) => !("$sort" in stage)), { $count: "n" }]).toArray(),
    ]);
    return { items: rows.map((row) => LeadMapper.toView(row as never)), total: count[0]?.n ?? 0 };
  }

  async campaignNames(ndid: string, hid: string): Promise<string[]> {
    const names = await this.leads.distinct("meta.campaign_name", { ndid, hId: hid, created_from: "facebook" });
    return names.filter((n): n is string => typeof n === "string" && n.trim() !== "").sort();
  }
}
