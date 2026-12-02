import { model, Schema, type Types } from "mongoose";

import type { ChallengePurpose, LoginMethod, PendingSignup } from "../types/auth.types.js";

/**
 * auth_login_challenges: logins, sign-ups and password resets waiting for their emailed code.
 * Only a hash of the code is stored. A code works until `expiresAt`; the document itself is
 * kept until `purgeAt` (an hour), so AUTH_OTP_MAX_PER_HOUR can count the codes an address
 * was sent, and MongoDB then deletes it (TTL index).
 */
export interface LoginChallengeDocument {
  _id: Types.ObjectId;
  challengeId: string;
  purpose: ChallengePurpose;
  method: LoginMethod;
  userId: Types.ObjectId | null;
  email: string;
  decoy: boolean;
  staff: boolean;
  googleSub: string | null;
  signup: PendingSignup | null;
  codeHash: string;
  attempts: number;
  sends: number;
  lastSentAt: Date;
  expiresAt: Date;
  purgeAt: Date;
  consumedAt: Date | null;
  ip: string | null;
  createdAt: Date;
}

const signupSchema = new Schema<PendingSignup>(
  {
    name: { type: String, required: true },
    phone: { type: String, default: null },
    passwordHash: { type: String, default: null },
    legacyHash: { type: String, required: true },
    googleSub: { type: String, default: null },
  },
  { _id: false },
);

const challengeSchema = new Schema<LoginChallengeDocument>(
  {
    challengeId: { type: String, required: true },
    purpose: { type: String, enum: ["login", "register", "password_reset"], required: true },
    method: { type: String, enum: ["password", "google", "otp"], required: true },
    userId: { type: Schema.Types.ObjectId, default: null },
    email: { type: String, required: true },
    decoy: { type: Boolean, default: false },
    staff: { type: Boolean, default: false },
    googleSub: { type: String, default: null },
    signup: { type: signupSchema, default: null },
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    sends: { type: Number, default: 1 },
    lastSentAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    purgeAt: { type: Date, required: true },
    consumedAt: { type: Date, default: null },
    ip: { type: String, default: null },
  },
  { collection: "auth_login_challenges", versionKey: false, timestamps: { createdAt: true, updatedAt: false } },
);

challengeSchema.index({ challengeId: 1 }, { unique: true });
// AUTH_OTP_MAX_PER_HOUR: codes sent to one address in the last hour
challengeSchema.index({ email: 1, createdAt: -1 });
challengeSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const LoginChallengeModel = model<LoginChallengeDocument>("AuthLoginChallenge", challengeSchema);
