import { ObjectIds } from "../../../shared/database/object-id.js";
import { RefreshTokenModel, type RefreshTokenDocument } from "../models/refresh-token.model.js";
import type {
  ActiveSession,
  NewRefreshToken,
  RefreshTokenStore,
  RevokeReason,
  StoredRefreshToken,
} from "../types/auth.types.js";

export class RefreshTokenRepository implements RefreshTokenStore {
  async create(token: NewRefreshToken): Promise<void> {
    await RefreshTokenModel.create({ ...token, userId: this.userId(token.userId) });
  }

  async findByHash(tokenHash: string): Promise<StoredRefreshToken | null> {
    const doc = await RefreshTokenModel.findOne({ tokenHash }).lean<RefreshTokenDocument>().exec();
    if (!doc) return null;
    return {
      tokenHash: doc.tokenHash,
      familyId: doc.familyId,
      userId: doc.userId.toString(),
      audience: doc.audience,
      staff: doc.staff === true,
      expiresAt: doc.expiresAt,
      revokedAt: doc.revokedAt ?? null,
      revokedReason: doc.revokedReason ?? null,
      replacedByHash: doc.replacedByHash ?? null,
    };
  }

  async markRotated(tokenHash: string, replacedByHash: string): Promise<boolean> {
    const result = await RefreshTokenModel.updateOne(
      { tokenHash, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: "rotated", replacedByHash } },
    ).exec();
    return result.modifiedCount === 1;
  }

  async revokeFamily(familyId: string, reason: RevokeReason): Promise<void> {
    await RefreshTokenModel.updateMany(
      { familyId, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: reason } },
    ).exec();
  }

  async revokeAllForUser(userId: string, reason: RevokeReason, exceptFamilyId?: string): Promise<void> {
    await RefreshTokenModel.updateMany(
      {
        userId: this.userId(userId),
        revokedAt: null,
        ...(exceptFamilyId ? { familyId: { $ne: exceptFamilyId } } : {}),
      },
      { $set: { revokedAt: new Date(), revokedReason: reason } },
    ).exec();
  }

  /**
   * One row per login (refresh-token family). A family is usable while one of its tokens is
   * neither revoked nor expired; that token says where the session was last used.
   * Index used: { userId: 1, revokedAt: 1 }.
   */
  async listActive(userId: string, audience: string, now: Date, limit: number): Promise<ActiveSession[]> {
    const rows = await RefreshTokenModel.aggregate<{
      _id: string;
      startedAt: Date;
      lastActiveAt: Date;
      expiresAt: Date;
      latest: Pick<RefreshTokenDocument, "platform" | "deviceId" | "ip" | "userAgent">;
    }>([
      { $match: { userId: this.userId(userId), audience } },
      {
        $group: {
          _id: "$familyId",
          startedAt: { $min: "$createdAt" },
          // the live token of the family: not revoked, not expired
          live: {
            $max: { $cond: [{ $and: [{ $eq: ["$revokedAt", null] }, { $gt: ["$expiresAt", now] }] }, 1, 0] },
          },
          lastActiveAt: { $max: "$createdAt" },
          expiresAt: { $max: "$expiresAt" },
          latest: {
            $top: {
              sortBy: { createdAt: -1 },
              output: { platform: "$platform", deviceId: "$deviceId", ip: "$ip", userAgent: "$userAgent" },
            },
          },
        },
      },
      { $match: { live: 1 } },
      { $sort: { lastActiveAt: -1 } },
      { $limit: limit },
    ]).exec();
    return rows.map((row) => ({
      sessionId: row._id,
      platform: (row.latest.platform as ActiveSession["platform"] | undefined) ?? "web",
      deviceId: row.latest.deviceId ?? null,
      ip: row.latest.ip ?? null,
      userAgent: row.latest.userAgent ?? null,
      startedAt: row.startedAt,
      lastActiveAt: row.lastActiveAt,
      expiresAt: row.expiresAt,
    }));
  }

  async revokeFamilyOfUser(familyId: string, userId: string, reason: RevokeReason): Promise<boolean> {
    const result = await RefreshTokenModel.updateMany(
      { familyId, userId: this.userId(userId), revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: reason } },
    ).exec();
    return result.modifiedCount > 0;
  }

  ensureIndexes(): Promise<void> {
    return RefreshTokenModel.createIndexes();
  }

  private userId(id: string) {
    const _id = ObjectIds.parse(id);
    if (!_id) throw new Error(`Invalid user id "${id}"`);
    return _id;
  }
}
