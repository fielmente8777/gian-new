import { randomUUID } from "node:crypto";

import mongoose from "mongoose";

import type { WelcomeEmailJob, WelcomeEmailState, WelcomeEmailStatus, WelcomeEmailStore } from "../types/team.types.js";

interface WelcomeEmailDocument {
  _id: string;
  ndid: string;
  email: string;
  /** what the email says; gian's sender (services/teamWelcome) builds the email from these */
  name?: string | null;
  hotelName?: string | null;
  access?: string[];
  link?: string | null;
  /** "gian" when gian sent it */
  sentBy?: string | null;
  status: WelcomeEmailStatus;
  token: string;
  requestedAt: Date;
  requestedBy: string | null;
  startedAt?: Date | null;
  sentAt?: Date | null;
  error?: string | null;
  sends?: number;
}

/**
 * team_welcome_emails: one document per team member (_id = the Zucks_users id), so the
 * welcome email has exactly one state and Zucks_users (nexon's collection) gets no new fields.
 * Every state change is a conditional write: two clicks, two servers or a restart can never
 * send the same email twice (SERVER-SAFETY.md §2).
 */
export class WelcomeEmailRepository implements WelcomeEmailStore {
  private get emails() {
    return mongoose.connection.collection<WelcomeEmailDocument>("team_welcome_emails");
  }

  async claim(
    job: Omit<WelcomeEmailJob, "token">,
    by: string | null,
    { resend, now, staleMs, cooldownMs }: { resend: boolean; now: Date; staleMs: number; cooldownMs: number },
  ): Promise<{ token: string } | { refused: "already_queued" | "already_sent" | "cooldown" }> {
    const token = randomUUID();
    const stale = new Date(now.getTime() - staleMs);
    const takeable: Record<string, unknown>[] = [
      { status: "failed" },
      { status: { $in: ["queued", "sending"] }, requestedAt: { $lt: stale } },
    ];
    if (resend) takeable.push({ status: "sent", sentAt: { $lt: new Date(now.getTime() - cooldownMs) } });
    try {
      // no document yet: the upsert inserts one; a document that is not takeable makes the
      // upsert try a second insert with the same _id, which the database refuses (E11000)
      await this.emails.updateOne(
        { _id: job.userId, $or: takeable },
        {
          $set: {
            ndid: job.ndid,
            email: job.email,
            name: job.name,
            hotelName: job.hotelName,
            access: job.access,
            link: job.link ?? null,
            status: "queued",
            token,
            requestedAt: now,
            requestedBy: by,
            error: null,
          },
          $setOnInsert: { sends: 0, sentAt: null },
        },
        { upsert: true },
      );
      return { token };
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
      const current = await this.emails.findOne({ _id: job.userId });
      if (current?.status === "sent") return { refused: resend ? "cooldown" : "already_sent" };
      return { refused: "already_queued" };
    }
  }

  async start(userId: string, token: string, now: Date): Promise<boolean> {
    const result = await this.emails.updateOne(
      { _id: userId, token, status: "queued" },
      { $set: { status: "sending", startedAt: now } },
    );
    return result.modifiedCount === 1;
  }

  async finish(userId: string, token: string, result: { ok: true } | { ok: false; error: string }, now: Date): Promise<void> {
    await this.emails.updateOne(
      { _id: userId, token, status: "sending" },
      result.ok
        ? { $set: { status: "sent", sentAt: now, error: null }, $inc: { sends: 1 } }
        : { $set: { status: "failed", error: result.error.slice(0, 300) } },
    );
  }

  async states(userIds: string[]): Promise<Map<string, WelcomeEmailState>> {
    const docs = userIds.length ? await this.emails.find({ _id: { $in: userIds.slice(0, 500) } }).toArray() : [];
    return new Map(
      docs.map((d) => [
        d._id,
        {
          status: d.status,
          requestedAt: d.requestedAt,
          requestedBy: d.requestedBy ?? null,
          sentAt: d.sentAt ?? null,
          error: d.error ?? null,
          sends: d.sends ?? 0,
        },
      ]),
    );
  }

  async forget(userId: string): Promise<void> {
    await this.emails.deleteOne({ _id: userId });
  }
}
