import mongoose, { type Types } from "mongoose";

import { ObjectIds } from "../../../shared/database/object-id.js";
import { LoginIdTakenError } from "../errors/viewers.errors.js";
import type { ViewerAccess, ViewerAccount, ViewerAccountStore, ViewerActor } from "../types/viewers.types.js";

interface ViewerAccountDocument {
  _id: Types.ObjectId;
  ndid: string;
  userId: string;
  loginId: string;
  email: string;
  name: string;
  passwordHash: string;
  enabled: boolean;
  /** missing on logins made before access could be chosen: everything */
  access?: ViewerAccess;
  tokenVersion: number;
  createdAt: Date;
  createdBy: ViewerActor;
  lastLoginAt: Date | null;
  passwordChangedAt: Date;
}

const DUPLICATE_KEY = 11000;

/**
 * viewer_accounts: the view-only logins, owned by the viewers module (nexon and gian never read
 * it). One document per login; its Zucks_users row (userId) is what nexon and gian see.
 */
export class ViewerAccountRepository implements ViewerAccountStore {
  private get accounts() {
    return mongoose.connection.collection<Omit<ViewerAccountDocument, "_id">>("viewer_accounts");
  }

  async create(doc: Omit<ViewerAccount, "id">): Promise<ViewerAccount> {
    try {
      const { insertedId } = await this.accounts.insertOne({ ...doc });
      return { ...doc, id: insertedId.toString() };
    } catch (error) {
      if ((error as { code?: number }).code === DUPLICATE_KEY) throw new LoginIdTakenError(doc.loginId);
      throw error;
    }
  }

  async findById(id: string): Promise<ViewerAccount | null> {
    const _id = ObjectIds.parse(id);
    if (!_id) return null;
    const doc = (await this.accounts.findOne({ _id } as never)) as ViewerAccountDocument | null;
    return doc ? ViewerAccountRepository.toAccount(doc) : null;
  }

  async findByLoginId(loginId: string): Promise<ViewerAccount | null> {
    const doc = (await this.accounts.findOne({ loginId })) as ViewerAccountDocument | null;
    return doc ? ViewerAccountRepository.toAccount(doc) : null;
  }

  async listByNdid(ndid: string): Promise<ViewerAccount[]> {
    const docs = (await this.accounts.find({ ndid }).sort({ _id: 1 }).limit(100).toArray()) as unknown as ViewerAccountDocument[];
    return docs.map((doc) => ViewerAccountRepository.toAccount(doc));
  }

  async loginIdsTaken(loginIds: string[]): Promise<string[]> {
    if (loginIds.length === 0) return [];
    const docs = await this.accounts.find({ loginId: { $in: loginIds } }, { projection: { loginId: 1 } }).toArray();
    return docs.map((doc) => doc.loginId);
  }

  async update(
    id: string,
    ndid: string,
    set: Partial<Pick<ViewerAccount, "enabled" | "passwordHash" | "passwordChangedAt" | "lastLoginAt" | "name" | "access">>,
    options: { bumpVersion?: boolean } = {},
  ): Promise<ViewerAccount | null> {
    const _id = ObjectIds.parse(id);
    if (!_id) return null;
    const doc = (await this.accounts.findOneAndUpdate(
      { _id, ndid } as never,
      { $set: set, ...(options.bumpVersion ? { $inc: { tokenVersion: 1 } } : {}) },
      { returnDocument: "after" },
    )) as ViewerAccountDocument | null;
    return doc ? ViewerAccountRepository.toAccount(doc) : null;
  }

  async remove(id: string, ndid: string): Promise<boolean> {
    const _id = ObjectIds.parse(id);
    if (!_id) return false;
    const result = await this.accounts.deleteOne({ _id, ndid } as never);
    return result.deletedCount > 0;
  }

  async ensureIndexes(): Promise<void> {
    await this.accounts.createIndex({ loginId: 1 }, { unique: true });
    await this.accounts.createIndex({ ndid: 1 });
  }

  private static toAccount(doc: ViewerAccountDocument): ViewerAccount {
    return {
      id: doc._id.toString(),
      ndid: doc.ndid,
      userId: doc.userId,
      loginId: doc.loginId,
      email: doc.email,
      name: doc.name,
      passwordHash: doc.passwordHash,
      enabled: doc.enabled !== false,
      access: { hids: doc.access?.hids ?? null, areas: doc.access?.areas ?? null },
      tokenVersion: doc.tokenVersion ?? 0,
      createdAt: doc.createdAt,
      createdBy: doc.createdBy,
      lastLoginAt: doc.lastLoginAt ?? null,
      passwordChangedAt: doc.passwordChangedAt,
    };
  }
}
