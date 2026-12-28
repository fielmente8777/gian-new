import mongoose, { Types } from "mongoose";

import { AiUsageLog } from "../models/gian-ai-credits.models.js";
import type { ChatApp, ChatLead, ChatUsagePage, ChatUsageQuery, ChatUsageRow, ChatUsageStore } from "../types/ai-credits.types.js";

/** gian's CHAT_GROUPS (services/aiCredits/usageBreakdown.service.ts): the apps whose AI answers guests */
const CHAT_APPS: Record<ChatApp, string[]> = {
  whatsapp: ["whatsapp_ai", "whatsapp_ai_agent", "whatsapp_voice"],
  instagram: ["instagram_ai"],
  messenger: ["messenger_ai"],
  website_chatbot: ["website_chatbot"],
};
const APPS = Object.keys(CHAT_APPS) as ChatApp[];
const appOf = {
  $switch: { branches: APPS.map((app) => ({ case: { $in: ["$service", CHAT_APPS[app]] }, then: app })), default: null },
};
const READ = { maxTimeMS: 8_000 };
const cents = (n: number) => Math.round(n * 100) / 100;

interface Sums {
  credits: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
  replies: number;
  failed: number;
}
const resum = {
  credits: { $sum: "$credits" },
  inputTokens: { $sum: "$inputTokens" },
  outputTokens: { $sum: "$outputTokens" },
  totalTokens: { $sum: "$totalTokens" },
  costUsd: { $sum: "$costUsd" },
};

/**
 * What each guest chat of a client cost, from aiusagelogs (what gian charged), with the lead the
 * chat belongs to. Read-only. One reply = one requestId, however many models it used.
 */
export class ChatUsageRepository implements ChatUsageStore {
  async list(ndid: string, q: ChatUsageQuery): Promise<ChatUsagePage> {
    const words = (q.search ?? "").split(/\s+/).filter(Boolean).map((w) => new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
    const [result] = await AiUsageLog.aggregate<{
      items: (Sums & { _id: { app: ChatApp; chat: string }; latest: { name?: string | null; contact?: string | null }; lastUsedAt: Date })[];
      matching: { n: number }[];
      linked: (Sums & { chats: number })[];
      unlinked: Sums[];
    }>([
      {
        $match: {
          tenantId: ndid,
          createdAt: { $gte: q.from },
          service: { $in: q.app ? CHAT_APPS[q.app] : APPS.flatMap((app) => CHAT_APPS[app]) },
        },
      },
      {
        $group: {
          _id: { app: appOf, chat: { $ifNull: ["$chatId", null] }, request: "$requestId" },
          credits: { $sum: "$chargedCredits" },
          inputTokens: { $sum: "$inputTokens" },
          outputTokens: { $sum: "$outputTokens" },
          totalTokens: { $sum: "$totalTokens" },
          costUsd: { $sum: { $cond: [{ $eq: ["$costCurrency", "USD"] }, "$actualCost", 0] } },
          failed: { $max: { $cond: [{ $eq: ["$status", "failed"] }, 1, 0] } },
          lastUsedAt: { $max: "$createdAt" },
          // documents compare by their first field, so $max keeps the newest name
          latest: { $max: { at: "$createdAt", name: "$chatName", contact: "$chatContact" } },
        },
      },
      {
        $group: {
          _id: { app: "$_id.app", chat: "$_id.chat" },
          ...resum,
          replies: { $sum: { $subtract: [1, "$failed"] } },
          failed: { $sum: "$failed" },
          lastUsedAt: { $max: "$lastUsedAt" },
          latest: { $max: "$latest" },
        },
      },
      {
        $facet: {
          items: [
            { $match: ChatUsageRepository.matching(words) },
            {
              $sort:
                q.sort === "recent"
                  ? { lastUsedAt: -1, _id: 1 }
                  : q.sort === "replies"
                    ? { replies: -1, credits: -1, _id: 1 }
                    : { credits: -1, totalTokens: -1, _id: 1 },
            },
            { $skip: (q.page - 1) * q.limit },
            { $limit: q.limit },
          ],
          matching: [{ $match: ChatUsageRepository.matching(words) }, { $count: "n" }],
          linked: [
            { $match: { "_id.chat": { $ne: null } } },
            { $group: { _id: null, ...resum, replies: { $sum: "$replies" }, failed: { $sum: "$failed" }, chats: { $sum: 1 } } },
          ],
          unlinked: [
            { $match: { "_id.chat": null } },
            { $group: { _id: null, ...resum, replies: { $sum: "$replies" }, failed: { $sum: "$failed" } } },
          ],
        },
      },
    ]).allowDiskUse(true);

    const rows = (result?.items ?? []).map(
      ({ _id, latest, ...row }): ChatUsageRow => ({
        chatId: _id.chat,
        app: _id.app,
        name: latest?.name ?? null,
        contact: latest?.contact ?? null,
        ...row,
        credits: cents(row.credits),
        lead: null,
      }),
    );
    const leads = await this.leads(ndid, rows);
    const linked = result?.linked[0];
    const unlinked = result?.unlinked[0];
    return {
      items: rows.map((r) => ({ ...r, lead: leads.get(r.chatId) ?? null })),
      page: q.page,
      limit: q.limit,
      total: result?.matching[0]?.n ?? 0,
      totals: {
        chats: linked?.chats ?? 0,
        replies: linked?.replies ?? 0,
        failed: linked?.failed ?? 0,
        credits: cents(linked?.credits ?? 0),
        totalTokens: linked?.totalTokens ?? 0,
        costUsd: linked?.costUsd ?? 0,
      },
      unlinked: { replies: unlinked?.replies ?? 0, credits: cents(unlinked?.credits ?? 0) },
    };
  }

  private static matching(words: RegExp[]) {
    return {
      "_id.chat": { $ne: null },
      ...(words.length ? { $and: words.map((w) => ({ $or: [{ "latest.name": w }, { "latest.contact": w }] })) } : {}),
    };
  }

  /**
   * The lead of each chat: the one the chat is linked to, else the one made from the chat, else
   * the newest of the same phone number (last 10 digits). Always inside the client's own account.
   */
  private async leads(ndid: string, rows: ChatUsageRow[]): Promise<Map<string, ChatLead>> {
    const found = new Map<string, ChatLead>();
    if (rows.length === 0) return found;
    const db = mongoose.connection;
    const ids = rows.map((r) => r.chatId).filter((id) => /^[a-f\d]{24}$/i.test(id)).map((id) => new Types.ObjectId(id));
    const link = { projection: { leadId: 1 }, ...READ };
    const [profile, whatsapp, instagram] = await Promise.all([
      db.collection("Zucks_profile").findOne({ ndid }, { projection: { hotels: 1 }, ...READ }),
      ids.length ? db.collection("whatsapp-conversations").find({ _id: { $in: ids }, ndid }, link).toArray() : [],
      ids.length ? db.collection("instagramconversations").find({ _id: { $in: ids }, ndid }, link).toArray() : [],
    ]);
    const hids = Object.keys((profile?.hotels as Record<string, unknown> | undefined) ?? {});
    if (hids.length === 0) return found;

    const linkOf = new Map([...whatsapp, ...instagram].filter((c) => c.leadId).map((c) => [String(c._id), String(c.leadId)]));
    const phoneOf = (raw: unknown) => {
      const digits = String(raw ?? "").replace(/\D/g, "");
      return digits.length >= 10 ? digits.slice(-10) : null;
    };
    const linkedIds = [...linkOf.values()].filter((id) => Types.ObjectId.isValid(id)).map((id) => new Types.ObjectId(id));
    const phones = [...new Set(rows.map((r) => phoneOf(r.contact)).filter((p): p is string => p !== null))];
    const docs = await db
      .collection("ContactUs")
      .find(
        {
          hId: { $in: hids },
          ndid,
          $or: [
            { _id: { $in: linkedIds } },
            { conversationId: { $in: [...rows.map((r) => r.chatId), ...ids] } },
            // "9870915224" also matches "+91 98709-15224"
            ...phones.map((p) => ({ Contact: new RegExp(`${p.split("").join("\\D*")}\\D*$`) })),
          ],
        },
        { projection: { Name: 1, Contact: 1, status: 1, created_from: 1, hId: 1, conversationId: 1 }, ...READ },
      )
      .sort({ _id: -1 })
      .toArray();

    for (const row of rows) {
      const phone = phoneOf(row.contact);
      const doc =
        docs.find((d) => String(d._id) === linkOf.get(row.chatId)) ??
        docs.find((d) => d.conversationId && String(d.conversationId) === row.chatId) ??
        (phone ? docs.find((d) => phoneOf(d.Contact) === phone) : undefined);
      if (!doc) continue;
      const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
      found.set(row.chatId, {
        id: String(doc._id),
        hid: String(doc.hId),
        name: text(doc.Name),
        stage: text(doc.status),
        source: text(doc.created_from),
      });
    }
    return found;
  }
}
