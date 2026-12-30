import mongoose, { Types } from "mongoose";

import { ObjectIds } from "../../../shared/database/object-id.js";
import type {
  NewPaymentLink,
  PaymentLinkQuery,
  PaymentLinkRecord,
  PaymentLinkSend,
  PaymentLinkStatus,
  PaymentLinkStore,
} from "../types/ai-payment-link.types.js";

interface LinkDoc extends Omit<PaymentLinkRecord, "id"> {
  _id: Types.ObjectId;
}

/** `ai_payment_links`: AI wallet payment links staff sent from the admin console. Owned by billing. */
export class AiPaymentLinkRepository implements PaymentLinkStore {
  private get collection() {
    return mongoose.connection.collection<LinkDoc>("ai_payment_links");
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex({ linkId: 1 }, { unique: true });
    await this.collection.createIndex({ ndid: 1, _id: -1 });
    await this.collection.createIndex({ status: 1, _id: -1 });
  }

  async create(link: NewPaymentLink): Promise<PaymentLinkRecord> {
    const _id = new Types.ObjectId();
    await this.collection.insertOne({ _id, ...link, paidAt: null, paymentId: null, sends: [] });
    return (await this.byId(String(_id)))!;
  }

  async byId(id: string): Promise<PaymentLinkRecord | null> {
    const _id = ObjectIds.parse(id);
    const doc = _id ? await this.collection.findOne({ _id }) : null;
    return doc ? AiPaymentLinkRepository.toRecord(doc) : null;
  }

  async byLinkId(linkId: string): Promise<PaymentLinkRecord | null> {
    const doc = await this.collection.findOne({ linkId });
    return doc ? AiPaymentLinkRepository.toRecord(doc) : null;
  }

  async list(query: PaymentLinkQuery): Promise<{ items: PaymentLinkRecord[]; nextCursor: string | null }> {
    const before = query.before ? ObjectIds.parse(query.before) : null;
    const docs = await this.collection
      .find({
        ...(query.ndid ? { ndid: query.ndid } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(before ? { _id: { $lt: before } } : {}),
      })
      .sort({ _id: -1 })
      .limit(query.limit + 1)
      .toArray();
    const page = docs.slice(0, query.limit);
    return {
      items: page.map(AiPaymentLinkRepository.toRecord),
      nextCursor: docs.length > query.limit ? String(page[page.length - 1]!._id) : null,
    };
  }

  async setStatus(
    linkId: string,
    status: Exclude<PaymentLinkStatus, "created">,
    paid?: { paymentId: string; at: Date },
  ): Promise<void> {
    await this.collection.updateOne(
      { linkId, status: "created" },
      { $set: { status, ...(paid ? { paidAt: paid.at, paymentId: paid.paymentId } : {}) } },
    );
  }

  async addSend(id: string, send: PaymentLinkSend): Promise<void> {
    const _id = ObjectIds.parse(id);
    if (_id) await this.collection.updateOne({ _id }, { $push: { sends: send } });
  }

  private static toRecord({ _id, ...rest }: LinkDoc): PaymentLinkRecord {
    return { ...rest, id: String(_id), sends: rest.sends ?? [] };
  }
}
