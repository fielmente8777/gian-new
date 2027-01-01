import mongoose from "mongoose";

import { KEEP_DAYS, type ChatRecord, type ChatSummary, type HistoryQuery, type LiveChatStore } from "../types/history.types.js";

type ChatDocument = Omit<ChatRecord, "id"> & { _id: string; messageCount: number; expiresAt: Date };
type SummaryDocument = Omit<ChatDocument, "messages">;

/**
 * live_chats (owned by gian-new): one document per request to speak to a person, with its
 * messages (capped by the desk). MongoDB deletes it KEEP_DAYS after it was made.
 */
export class LiveChatsRepository implements LiveChatStore {
  private get collection() {
    return mongoose.connection.collection<ChatDocument>("live_chats");
  }

  async save(records: ChatRecord[]): Promise<void> {
    if (!records.length) return;
    await this.collection.bulkWrite(
      records.map(({ id, ...record }) => ({
        replaceOne: {
          filter: { _id: id },
          replacement: {
            ...record,
            messageCount: record.messages.length,
            expiresAt: new Date(record.createdAt.getTime() + KEEP_DAYS * 86_400_000),
          },
          upsert: true,
        },
      })),
      { ordered: false },
    );
  }

  async list(ndid: string, { hid, status, before, limit }: HistoryQuery): Promise<ChatSummary[]> {
    const docs = await this.collection
      .find<SummaryDocument>(
        {
          ndid,
          hid,
          ...(status ? { status } : {}),
          // older than the last row of the page before; the id decides between equal times
          ...(before
            ? { $or: [{ createdAt: { $lt: before.createdAt } }, { createdAt: before.createdAt, _id: { $lt: before.id } }] }
            : {}),
        },
        { projection: { messages: 0 } },
      )
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .toArray();
    return docs.map(LiveChatsRepository.view);
  }

  async find(ndid: string, id: string): Promise<ChatRecord | null> {
    const doc = await this.collection.findOne({ _id: id, ndid });
    return doc ? LiveChatsRepository.view(doc) : null;
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex({ ndid: 1, hid: 1, createdAt: -1, _id: -1 });
    await this.collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  }

  private static view<T extends { _id: string; expiresAt: Date }>({ _id, expiresAt: _expiresAt, ...doc }: T) {
    return { id: _id, ...doc };
  }
}
