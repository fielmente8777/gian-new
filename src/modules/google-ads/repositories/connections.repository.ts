import mongoose, { Types } from "mongoose";

import { ObjectIds } from "../../../shared/database/object-id.js";
import type {
  ConnectionKind,
  ConnectionStatus,
  ConnectionStore,
  NewConnection,
  StoredConnection,
} from "../types/google-ads.types.js";

interface ConnectionDocument extends Omit<StoredConnection, "id"> {
  _id: Types.ObjectId;
}

/**
 * google_ads_connections (owned by gian-new): one document per Google sign-in. The refresh token
 * is stored sealed (AES-256-GCM, GOOGLE_ADS_TOKEN_SECRET). A reconnect of the same Google login by
 * the same owner updates its document, so the links that use it keep working.
 */
export class ConnectionsRepository implements ConnectionStore {
  private get collection() {
    return mongoose.connection.collection<ConnectionDocument>("google_ads_connections");
  }

  async upsert(c: NewConnection): Promise<StoredConnection> {
    const now = new Date();
    const doc = await this.collection.findOneAndUpdate(
      { kind: c.kind, ndid: c.ndid, googleAccountId: c.googleAccountId },
      {
        $set: {
          hid: c.hid,
          googleEmail: c.googleEmail,
          refreshTokenSealed: c.refreshTokenSealed,
          status: "active" as ConnectionStatus,
          lastError: null,
          lastErrorCode: null,
          updatedAt: now,
        },
        $setOnInsert: {
          kind: c.kind,
          ndid: c.ndid,
          googleAccountId: c.googleAccountId,
          accountsCheckedAt: null,
          accountCount: 0,
          createdBy: c.createdBy,
          createdAt: now,
        },
      },
      { upsert: true, returnDocument: "after" },
    );
    if (!doc) throw new Error("google_ads_connections upsert returned nothing");
    return ConnectionsRepository.view(doc);
  }

  async findById(id: string): Promise<StoredConnection | null> {
    const _id = ObjectIds.parse(id);
    if (!_id) return null;
    const doc = await this.collection.findOne({ _id });
    return doc ? ConnectionsRepository.view(doc) : null;
  }

  async list(
    filter: { kind?: ConnectionKind; ndid?: string; status?: ConnectionStatus[] } = {},
  ): Promise<StoredConnection[]> {
    const docs = await this.collection
      .find({
        ...(filter.kind ? { kind: filter.kind } : {}),
        ...(filter.ndid ? { ndid: filter.ndid } : {}),
        ...(filter.status ? { status: { $in: filter.status } } : {}),
      })
      .sort({ kind: 1, createdAt: 1 })
      .limit(500)
      .toArray();
    return docs.map(ConnectionsRepository.view);
  }

  async agencyByGoogleAccount(googleAccountId: string): Promise<StoredConnection | null> {
    const doc = await this.collection.findOne({ kind: "agency", googleAccountId, status: { $ne: "revoked" } });
    return doc ? ConnectionsRepository.view(doc) : null;
  }

  async markChecked(id: string, accountCount: number): Promise<void> {
    const _id = ObjectIds.parse(id);
    if (!_id) return;
    const now = new Date();
    await this.collection.updateOne(
      { _id },
      {
        $set: {
          accountsCheckedAt: now,
          accountCount,
          status: "active",
          lastError: null,
          lastErrorCode: null,
          updatedAt: now,
        },
      },
    );
  }

  async markBroken(id: string, code: string, words: string): Promise<void> {
    const _id = ObjectIds.parse(id);
    if (!_id) return;
    // a sign-in Google rejected is broken; other problems (access level, rate limit) are only noted
    const broken = code === "SIGN_IN_EXPIRED" || code === "SIGN_IN_REJECTED";
    await this.collection.updateOne(
      { _id, status: { $ne: "revoked" } },
      {
        $set: {
          ...(broken ? { status: "broken" as ConnectionStatus } : {}),
          lastError: words.slice(0, 500),
          lastErrorCode: code,
          updatedAt: new Date(),
        },
      },
    );
  }

  async markOk(id: string): Promise<void> {
    const _id = ObjectIds.parse(id);
    if (!_id) return;
    await this.collection.updateOne(
      { _id, status: { $ne: "revoked" }, $or: [{ lastError: { $ne: null } }, { status: "broken" }] },
      { $set: { status: "active", lastError: null, lastErrorCode: null, updatedAt: new Date() } },
    );
  }

  async revoke(id: string): Promise<void> {
    const _id = ObjectIds.parse(id);
    if (!_id) return;
    // the token is wiped, not only flagged: a revoked sign-in can never be used again
    await this.collection.updateOne(
      { _id },
      { $set: { status: "revoked", refreshTokenSealed: "", updatedAt: new Date() } },
    );
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex(
      { kind: 1, ndid: 1, googleAccountId: 1 },
      { unique: true, name: "owner_login_unique" },
    );
    await this.collection.createIndex({ googleAccountId: 1 });
  }

  private static view(doc: ConnectionDocument): StoredConnection {
    return {
      id: doc._id.toHexString(),
      kind: doc.kind,
      ndid: doc.ndid ?? null,
      hid: doc.hid ?? null,
      googleAccountId: doc.googleAccountId,
      googleEmail: doc.googleEmail ?? null,
      status: doc.status ?? "active",
      lastError: doc.lastError ?? null,
      lastErrorCode: doc.lastErrorCode ?? null,
      accountsCheckedAt: doc.accountsCheckedAt ?? null,
      accountCount: doc.accountCount ?? 0,
      createdBy: doc.createdBy ?? { type: "system", id: null, email: null },
      createdAt: doc.createdAt ?? doc._id.getTimestamp(),
      updatedAt: doc.updatedAt ?? doc._id.getTimestamp(),
      refreshTokenSealed: doc.refreshTokenSealed ?? "",
    };
  }
}
