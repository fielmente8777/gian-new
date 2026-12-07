import mongoose from "mongoose";

import { BusinessDay } from "../../../shared/utils/business-day.js";
import type {
  CallCaller,
  CallDay,
  CallStatsStore,
  CallTotals,
  CountBy,
  PropertyScope,
  Window,
} from "../types/analytics.types.js";

// a plain query or pipeline stage, as the MongoDB driver takes it
type Document = Record<string, unknown>;

/** Exotel outcomes that count as a missed call on the daily chart (gian's rule). */
const MISSED_STATUSES = ["incomplete", "client-hangup", "no-answer", "busy", "failed", "canceled"];

/**
 * Reads gian's `calls` (Exotel calls, written by gian). Read-only. A call is `{ ndid, hid, from,
 * to, status, direction, stage, duration (seconds, 0 = nobody answered), followUpDate, createdAt }`.
 */
export class CallStatsRepository implements CallStatsStore {
  private get calls() {
    return mongoose.connection.collection("calls");
  }

  private static match({ ndid, hid }: PropertyScope, window: Window): Document {
    return { $match: { ndid, hid, createdAt: { $gte: window.start, $lte: window.end } } };
  }

  async totals(scope: PropertyScope, window: Window): Promise<CallTotals> {
    const [r] = await this.calls
      .aggregate([
        CallStatsRepository.match(scope, window),
        {
          $group: {
            _id: null,
            totalCalls: { $sum: 1 },
            successfulCalls: { $sum: { $cond: [{ $gt: ["$duration", 0] }, 1, 0] } },
            missedCalls: { $sum: { $cond: [{ $eq: ["$duration", 0] }, 1, 0] } },
            followUps: { $sum: { $cond: [{ $ne: [{ $ifNull: ["$followUpDate", null] }, null] }, 1, 0] } },
            totalTalkTime: { $sum: { $ifNull: ["$duration", 0] } },
            averageDuration: { $avg: "$duration" },
          },
        },
      ])
      .toArray();
    return {
      totalCalls: r?.totalCalls ?? 0,
      successfulCalls: r?.successfulCalls ?? 0,
      missedCalls: r?.missedCalls ?? 0,
      followUps: r?.followUps ?? 0,
      totalTalkTime: r?.totalTalkTime ?? 0,
      averageDuration: Math.round((r?.averageDuration ?? 0) * 100) / 100,
    };
  }

  async byDay(scope: PropertyScope, window: Window): Promise<CallDay[]> {
    const rows = await this.calls
      .aggregate([
        CallStatsRepository.match(scope, window),
        {
          $group: {
            // the hotel's day, not the server's (UTC)
            _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: BusinessDay.TIMEZONE } },
            totalCalls: { $sum: 1 },
            successfulCalls: {
              $sum: { $cond: [{ $and: [{ $gt: ["$duration", 0] }, { $eq: ["$status", "completed"] }] }, 1, 0] },
            },
            missedCalls: { $sum: { $cond: [{ $in: ["$status", MISSED_STATUSES] }, 1, 0] } },
          },
        },
        { $sort: { _id: 1 } },
      ])
      .toArray();
    return rows.map((r) => ({
      date: String(r._id),
      totalCalls: r.totalCalls,
      successfulCalls: r.successfulCalls,
      missedCalls: r.missedCalls,
    }));
  }

  async countBy(scope: PropertyScope, window: Window, field: "status" | "direction" | "stage"): Promise<CountBy[]> {
    const rows = await this.calls
      .aggregate([
        CallStatsRepository.match(scope, window),
        { $group: { _id: `$${field}`, count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ])
      .toArray();
    return rows.map((r) => ({ key: r._id === null || r._id === undefined ? null : String(r._id), count: r.count }));
  }

  async topCallers(scope: PropertyScope, window: Window, limit: number): Promise<CallCaller[]> {
    const rows = await this.calls
      .aggregate([
        CallStatsRepository.match(scope, window),
        {
          $group: {
            _id: "$from",
            totalCalls: { $sum: 1 },
            totalTalkTime: { $sum: { $ifNull: ["$duration", 0] } },
            averageDuration: { $avg: "$duration" },
            lastCall: { $max: "$createdAt" },
          },
        },
        { $sort: { totalCalls: -1 } },
        { $limit: limit },
      ])
      .toArray();
    return rows.map((r) => ({
      phoneNumber: r._id === null || r._id === undefined ? null : String(r._id),
      totalCalls: r.totalCalls,
      totalTalkTime: r.totalTalkTime,
      averageDuration: Math.round((r.averageDuration ?? 0) * 100) / 100,
      lastCall: r.lastCall ?? null,
    }));
  }
}
