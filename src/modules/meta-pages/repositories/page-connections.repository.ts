import mongoose, { Types } from "mongoose";

import type {
  PageConnectionDocumentView,
  PageConnectionStore,
  PageLink,
  StoredPage,
} from "../types/meta-pages.types.js";

/** gian's PageConnection.model.ts: one document per sign-in with Meta, keyed by the client that started it. */
interface PageConnectionDocument {
  _id: Types.ObjectId;
  ndid: string;
  hid: string;
  account_id?: string;
  account_name?: string;
  account_email?: string;
  longLivedToken?: string;
  isSynced?: boolean;
  pages?: StoredPage[];
  createdAt?: Date;
  updatedAt?: Date;
}

/**
 * pageconnections, the raw collection. gian owns its schema: it writes it when a hotel signs
 * in with Meta, and its lead webhook reads `pages[].ndid/hid` to know whose lead it is. Here
 * staff only set those two fields and refresh the pages; nothing else is touched.
 */
export class PageConnectionsRepository implements PageConnectionStore {
  private get collection() {
    return mongoose.connection.collection<PageConnectionDocument>("pageconnections");
  }

  async all(): Promise<PageConnectionDocumentView[]> {
    // _id order is the natural order gian's findOne reads in
    const docs = await this.collection.find({}).sort({ _id: 1 }).toArray();
    return docs.map(PageConnectionsRepository.toView);
  }

  async findById(connectionId: string): Promise<PageConnectionDocumentView | null> {
    if (!Types.ObjectId.isValid(connectionId)) return null;
    const doc = await this.collection.findOne({ _id: new Types.ObjectId(connectionId) });
    return doc ? PageConnectionsRepository.toView(doc) : null;
  }

  async setLink(pageId: string, link: PageLink | null): Promise<number> {
    const $set = link
      ? { "pages.$[p].ndid": link.ndid, "pages.$[p].hid": link.hid }
      : { "pages.$[p].ndid": null, "pages.$[p].hid": null };
    const result = await this.collection.updateMany(
      { "pages.id": pageId },
      { $set, $currentDate: { updatedAt: true } },
      { arrayFilters: [{ "p.id": pageId }] },
    );
    return result.matchedCount;
  }

  async savePages(connectionId: string, pages: StoredPage[]): Promise<void> {
    await this.collection.updateOne(
      { _id: new Types.ObjectId(connectionId) },
      { $set: { pages: pages.map(PageConnectionsRepository.withSubdocumentId) }, $currentDate: { updatedAt: true } },
    );
  }

  async unlinkProperty(property: PageLink): Promise<number> {
    const result = await this.collection.updateMany(
      { pages: { $elemMatch: { ndid: property.ndid, hid: property.hid } } },
      { $set: { "pages.$[p].ndid": null, "pages.$[p].hid": null }, $currentDate: { updatedAt: true } },
      { arrayFilters: [{ "p.ndid": property.ndid, "p.hid": property.hid }] },
    );
    return result.modifiedCount;
  }

  async deleteById(connectionId: string): Promise<void> {
    if (!Types.ObjectId.isValid(connectionId)) return;
    await this.collection.deleteOne({ _id: new Types.ObjectId(connectionId) });
  }

  async saveSignIn(
    ndid: string,
    hid: string,
    fields: { accountId: string; accountName: string | null; accountEmail: string | null; longLivedToken: string },
    pages: StoredPage[],
  ): Promise<string> {
    // keyed by ndid alone: gian's index on ndid is unique, so a second property of the same client
    // signs in to the same document (its pages carry their own ndid/hid)
    const doc = await this.collection.findOneAndUpdate(
      { ndid },
      {
        $set: {
          account_id: fields.accountId,
          account_name: fields.accountName ?? fields.accountId,
          ...(fields.accountEmail ? { account_email: fields.accountEmail } : {}),
          longLivedToken: fields.longLivedToken,
          pages: pages.map(PageConnectionsRepository.withSubdocumentId),
        },
        $setOnInsert: { ndid, hid, isSynced: false, createdAt: new Date() },
        $currentDate: { updatedAt: true },
      },
      { upsert: true, returnDocument: "after" },
    );
    return doc!._id.toHexString();
  }

  /** Mongoose gives every page subdocument an _id; new ones written here get one too. */
  private static withSubdocumentId(page: StoredPage): StoredPage {
    return page._id ? page : { ...page, _id: new Types.ObjectId() };
  }

  private static toView(doc: PageConnectionDocument): PageConnectionDocumentView {
    return {
      id: doc._id.toHexString(),
      ndid: doc.ndid,
      hid: String(doc.hid),
      accountId: doc.account_id ?? null,
      accountName: doc.account_name ?? null,
      accountEmail: doc.account_email ?? null,
      longLivedToken: doc.longLivedToken ?? null,
      updatedAt: doc.updatedAt ?? null,
      pages: Array.isArray(doc.pages) ? doc.pages.filter((p) => p && typeof p.id === "string") : [],
    };
  }
}
