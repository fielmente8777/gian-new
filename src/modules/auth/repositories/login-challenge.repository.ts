import { ObjectIds } from "../../../shared/database/object-id.js";
import { LOGIN_CODE_HOURLY_WINDOW_MS } from "../constants/auth.constants.js";
import { LoginChallengeModel, type LoginChallengeDocument } from "../models/login-challenge.model.js";
import type {
  LoginChallenge,
  LoginChallengeStore,
  LoginCodeReplacement,
  NewLoginChallenge,
} from "../types/auth.types.js";

/**
 * auth_login_challenges. Every change that must happen once (count an attempt, use a code,
 * swap a code) is a single conditional update, so two requests at the same moment can never
 * both win.
 */
export class LoginChallengeRepository implements LoginChallengeStore {
  async create({ id, userId, ...rest }: NewLoginChallenge): Promise<void> {
    await LoginChallengeModel.create({
      ...rest,
      challengeId: id,
      userId: userId === null ? null : LoginChallengeRepository.objectId(userId),
      purgeAt: LoginChallengeRepository.purgeAfter(rest.lastSentAt),
    });
  }

  async find(id: string): Promise<LoginChallenge | null> {
    const doc = await LoginChallengeModel.findOne({ challengeId: id }).lean<LoginChallengeDocument>().exec();
    return doc ? LoginChallengeRepository.toRecord(doc) : null;
  }

  async recordAttempt(id: string, maxAttempts: number): Promise<boolean> {
    const result = await LoginChallengeModel.updateOne(
      { challengeId: id, consumedAt: null, attempts: { $lt: maxAttempts } },
      { $inc: { attempts: 1 } },
    ).exec();
    return result.modifiedCount === 1;
  }

  async consume(id: string, at: Date): Promise<boolean> {
    const result = await LoginChallengeModel.updateOne(
      { challengeId: id, consumedAt: null },
      { $set: { consumedAt: at } },
    ).exec();
    return result.modifiedCount === 1;
  }

  async replaceCode(
    id: string,
    code: LoginCodeReplacement,
    sentBefore: Date,
    maxSends: number,
    now: Date,
  ): Promise<boolean> {
    const result = await LoginChallengeModel.updateOne(
      {
        challengeId: id,
        consumedAt: null,
        expiresAt: { $gt: now },
        lastSentAt: { $lte: sentBefore },
        sends: { $lt: maxSends },
      },
      {
        $set: code,
        $inc: { sends: 1 },
        // the hourly count must still see this send for a full hour
        $max: { purgeAt: LoginChallengeRepository.purgeAfter(code.lastSentAt) },
      },
    ).exec();
    return result.modifiedCount === 1;
  }

  async delete(id: string): Promise<void> {
    await LoginChallengeModel.deleteOne({ challengeId: id }).exec();
  }

  /** Sum of `sends` over the address's challenges of the window (index: email + createdAt). */
  async sendsSince(email: string, since: Date): Promise<number> {
    const [row] = await LoginChallengeModel.aggregate<{ total: number }>([
      { $match: { email, createdAt: { $gte: since } } },
      { $group: { _id: null, total: { $sum: "$sends" } } },
    ]).exec();
    return row?.total ?? 0;
  }

  ensureIndexes(): Promise<void> {
    return LoginChallengeModel.createIndexes();
  }

  private static toRecord(doc: LoginChallengeDocument): LoginChallenge {
    return {
      id: doc.challengeId,
      purpose: doc.purpose,
      method: doc.method,
      userId: doc.userId ? doc.userId.toString() : null,
      email: doc.email,
      decoy: doc.decoy === true,
      staff: doc.staff === true,
      googleSub: doc.googleSub ?? null,
      signup: doc.signup
        ? {
            name: doc.signup.name,
            phone: doc.signup.phone ?? null,
            passwordHash: doc.signup.passwordHash ?? null,
            legacyHash: doc.signup.legacyHash,
            googleSub: doc.signup.googleSub ?? null,
          }
        : null,
      codeHash: doc.codeHash,
      attempts: doc.attempts,
      sends: doc.sends,
      lastSentAt: doc.lastSentAt,
      expiresAt: doc.expiresAt,
      consumedAt: doc.consumedAt ?? null,
      ip: doc.ip ?? null,
    };
  }

  private static purgeAfter(sentAt: Date): Date {
    return new Date(sentAt.getTime() + LOGIN_CODE_HOURLY_WINDOW_MS);
  }

  private static objectId(id: string) {
    const _id = ObjectIds.parse(id);
    if (!_id) throw new Error(`Invalid user id "${id}"`);
    return _id;
  }
}
