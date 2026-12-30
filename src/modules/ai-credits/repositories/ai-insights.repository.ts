import mongoose from "mongoose";

import { AiCreditTransaction, AiProviderCall, AiUsageLog } from "../models/gian-ai-credits.models.js";
import type {
  ActiveDay,
  AiInsightsStore,
  BilledDay,
  CallDay,
  ChargeDay,
  ModelTokenDay,
  PaidRecharge,
} from "../types/ai-insights.types.js";

const day = { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "UTC" } };
const tokens = {
  $cond: [{ $gt: ["$totalTokens", 0] }, "$totalTokens", { $add: ["$inputTokens", "$outputTokens"] }],
};

/**
 * Read-only aggregations behind the AI profit and adoption screens:
 *   aiprovidercalls         every AI call (who, which feature and model, tokens, ok or failed)
 *   aiusagelogs             what each use charged the hotel's wallet (history rows: never charged)
 *   aicredittransactions    free credits staff gave (positive adjustments)
 *   ai_provider_cost_daily  OpenAI's real bill per day and line item ("<model>, <kind>")
 *   payments                AI credit recharges paid (kind ai_credits, status SUCCESS)
 */
export class AiInsightsRepository implements AiInsightsStore {
  async callDays(from: Date, to: Date, tenantId?: string): Promise<CallDay[]> {
    const ok = (expr: unknown) => ({ $cond: [{ $eq: ["$status", "success"] }, expr, 0] });
    const rows = await AiProviderCall.aggregate<{
      _id: { date: string; tenantId: string | null; service: string; provider: string; model: string; costCurrency: string };
      calls: number;
      failed: number;
      tokens: number;
      inputTokens: number;
      outputTokens: number;
      cost: number;
      lastAt: Date | null;
    }>([
      { $match: { createdAt: { $gte: from, $lt: to }, ...(tenantId ? { tenantId } : {}) } },
      {
        $group: {
          _id: {
            date: day,
            tenantId: "$tenantId",
            service: "$service",
            provider: "$provider",
            model: "$model",
            costCurrency: "$costCurrency",
          },
          calls: { $sum: 1 },
          failed: { $sum: { $cond: [{ $eq: ["$status", "failed"] }, 1, 0] } },
          tokens: { $sum: ok(tokens) },
          inputTokens: { $sum: ok({ $ifNull: ["$inputTokens", 0] }) },
          outputTokens: { $sum: ok({ $ifNull: ["$outputTokens", 0] }) },
          cost: { $sum: "$cost" },
          lastAt: { $max: "$createdAt" },
        },
      },
    ]);
    return rows.map((r) => ({
      date: r._id.date,
      tenantId: r._id.tenantId ?? null,
      service: r._id.service,
      provider: r._id.provider,
      model: r._id.model,
      costCurrency: r._id.costCurrency ?? "UNKNOWN",
      calls: r.calls,
      failed: r.failed,
      tokens: r.tokens,
      inputTokens: r.inputTokens,
      outputTokens: r.outputTokens,
      cost: r.cost ?? 0,
      lastAt: r.lastAt ?? null,
    }));
  }

  async modelTokenDays(from: Date, to: Date): Promise<ModelTokenDay[]> {
    const rows = await AiProviderCall.aggregate<{ _id: { date: string; provider: string; model: string }; tokens: number }>([
      { $match: { createdAt: { $gte: from, $lt: to }, status: "success" } },
      { $group: { _id: { date: day, provider: "$provider", model: "$model" }, tokens: { $sum: tokens } } },
    ]);
    return rows.map((r) => ({ date: r._id.date, provider: r._id.provider, model: r._id.model, tokens: r.tokens }));
  }

  async chargeDays(from: Date, to: Date, tenantId?: string): Promise<ChargeDay[]> {
    const rows = await AiUsageLog.aggregate<{
      _id: { date: string; tenantId: string; service: string };
      uses: number;
      failed: number;
      charged: number;
    }>([
      { $match: { createdAt: { $gte: from, $lt: to }, history: { $ne: true }, ...(tenantId ? { tenantId } : {}) } },
      {
        $group: {
          _id: { date: day, tenantId: "$tenantId", service: "$service" },
          uses: { $sum: 1 },
          failed: { $sum: { $cond: [{ $eq: ["$status", "failed"] }, 1, 0] } },
          charged: { $sum: "$chargedCredits" },
        },
      },
    ]);
    return rows.map((r) => ({
      date: r._id.date,
      tenantId: r._id.tenantId,
      service: r._id.service,
      uses: r.uses,
      failed: r.failed,
      charged: r.charged ?? 0,
    }));
  }

  private get costs() {
    return mongoose.connection.collection<{ date: string; lineItem: string; amountUsd: number }>("ai_provider_cost_daily");
  }

  async billedDays(fromDay: string, toDay: string): Promise<BilledDay[]> {
    const rows = await this.costs
      .aggregate<{ _id: { date: string; model: string }; usd: number }>([
        { $match: { date: { $gte: fromDay, $lte: toDay } } },
        // "gpt-6.1-terra, cache writes" → "gpt-6.1-terra"
        {
          $group: {
            _id: { date: "$date", model: { $arrayElemAt: [{ $split: ["$lineItem", ", "] }, 0] } },
            usd: { $sum: "$amountUsd" },
          },
        },
      ])
      .toArray();
    return rows.map((r) => ({ date: r._id.date, model: r._id.model, usd: r.usd }));
  }

  async paid(from: Date, to: Date, ndid?: string): Promise<PaidRecharge[]> {
    const rows = await mongoose.connection
      .collection("payments")
      .aggregate<{
        _id: { ndid: string; packageName: string | null };
        count: number;
        taxablePaise: number;
        totalPaise: number;
        credits: number;
      }>([
        { $match: { kind: "ai_credits", status: "SUCCESS", paidAt: { $gte: from, $lt: to }, ...(ndid ? { ndid } : {}) } },
        {
          $group: {
            _id: { ndid: "$ndid", packageName: "$aiCredits.packageName" },
            count: { $sum: 1 },
            // older rows without the split: the whole amount less 18% GST
            taxablePaise: { $sum: { $ifNull: ["$aiCredits.taxablePaise", { $divide: ["$amount", 1.18] }] } },
            totalPaise: { $sum: "$amount" },
            credits: { $sum: { $ifNull: ["$aiCredits.credits", 0] } },
          },
        },
      ])
      .toArray();
    return rows.map((r) => ({
      ndid: r._id.ndid,
      packageName: r._id.packageName ?? "Recharge",
      count: r.count,
      taxablePaise: Math.round(r.taxablePaise),
      totalPaise: r.totalPaise,
      credits: r.credits,
    }));
  }

  async freeCredits(from: Date, to: Date): Promise<Map<string, number>> {
    const rows = await AiCreditTransaction.aggregate<{ _id: string; amount: number }>([
      { $match: { type: "adjustment", amount: { $gt: 0 }, createdAt: { $gte: from, $lt: to } } },
      { $group: { _id: "$tenantId", amount: { $sum: "$amount" } } },
    ]);
    return new Map(rows.map((r) => [r._id, r.amount]));
  }

  async activeDays(from: Date, to: Date): Promise<ActiveDay[]> {
    const rows = await AiProviderCall.aggregate<{ _id: string; clients: number; calls: number }>([
      { $match: { createdAt: { $gte: from, $lt: to }, tenantId: { $ne: null } } },
      { $group: { _id: day, tenants: { $addToSet: "$tenantId" }, calls: { $sum: 1 } } },
      { $project: { clients: { $size: "$tenants" }, calls: 1 } },
      { $sort: { _id: 1 } },
    ]);
    return rows.map((r) => ({ date: r._id, clients: r.clients, calls: r.calls }));
  }

  async firstCalls(tenantIds: string[]): Promise<Map<string, Date>> {
    if (!tenantIds.length) return new Map();
    const rows = await AiProviderCall.aggregate<{ _id: string; first: Date }>([
      { $match: { tenantId: { $in: tenantIds } } },
      { $group: { _id: "$tenantId", first: { $min: "$createdAt" } } },
    ]);
    return new Map(rows.map((r) => [r._id, r.first]));
  }
}
