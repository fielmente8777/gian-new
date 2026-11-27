import mongoose, { Types } from "mongoose";

import { ObjectIds } from "../../../shared/database/object-id.js";
import type { Channel, Creator, OutreachCampaign, OutreachStatus } from "../types/trade-directory.types.js";

interface CampaignDoc extends Omit<OutreachCampaign, "id"> {
  _id: Types.ObjectId;
  partnerIds: string[];
  /** index of the next partner to send to */
  cursor: number;
  claimToken: string | null;
  heartbeatAt: Date | null;
  /** the email's HTML design, if any (never sent back in lists) */
  html?: string | null;
}

/** what the runner works from */
export type CampaignWork = OutreachCampaign & { partnerIds: string[]; cursor: number; html: string | null };

interface LogDoc {
  _id: Types.ObjectId;
  campaignId: string;
  partnerId: string;
  ndid: string;
  channel: Channel;
  status: "sending" | "sent" | "failed" | "skipped";
  error: string | null;
  at: Date;
}

/** a running campaign that has not checked in for this long is taken over by the next tick */
export const CAMPAIGN_STALE_MS = 3 * 60_000;
export const ACTIVE_STATUSES: OutreachStatus[] = ["queued", "running", "paused"];

/** `trade_outreach` (campaigns) and `trade_outreach_log` (one row per partner per campaign). */
export class OutreachRepository {
  private get campaigns() {
    return mongoose.connection.collection<CampaignDoc>("trade_outreach");
  }

  private get log() {
    return mongoose.connection.collection<LogDoc>("trade_outreach_log");
  }

  async ensureIndexes(): Promise<void> {
    await Promise.all([
      this.campaigns.createIndex({ ndid: 1, createdAt: -1 }),
      this.campaigns.createIndex({ status: 1, createdAt: 1 }),
      // one message per partner per campaign, even after a crash and a retake
      this.log.createIndex({ campaignId: 1, partnerId: 1 }, { unique: true }),
      this.log.createIndex({ partnerId: 1, at: -1 }),
    ]);
  }

  async create(
    input: {
      id: string;
      ndid: string;
      channel: Channel;
      createdBy: Creator;
      subject: string | null;
      message: string | null;
      template: string | null;
      html: string | null;
      audience: string | null;
      partnerIds: string[];
      creditsPerMessage: number;
      creditsCharged: number;
      hid: string | null;
      rupeesPerMessage: number;
      rupeesCharged: number;
    },
    now: Date,
  ): Promise<OutreachCampaign> {
    const doc: CampaignDoc = {
      _id: new Types.ObjectId(input.id),
      ndid: input.ndid,
      channel: input.channel,
      createdBy: input.createdBy,
      subject: input.subject,
      message: input.message,
      template: input.template,
      html: input.html,
      design: Boolean(input.html),
      audience: input.audience,
      recipients: input.partnerIds.length,
      partnerIds: input.partnerIds,
      cursor: 0,
      status: "queued",
      sent: 0,
      failed: 0,
      skipped: 0,
      creditsPerMessage: input.creditsPerMessage,
      creditsCharged: input.creditsCharged,
      creditsRefunded: 0,
      hid: input.hid,
      rupeesPerMessage: input.rupeesPerMessage,
      rupeesCharged: input.rupeesCharged,
      rupeesRefunded: 0,
      pausedUntil: null,
      lastError: null,
      createdAt: now,
      finishedAt: null,
      claimToken: null,
      heartbeatAt: null,
    };
    await this.campaigns.insertOne(doc);
    return OutreachRepository.campaign(doc);
  }

  /** a fresh id, so the credit charge can be keyed on the campaign before it is saved */
  static newId(): string {
    return new Types.ObjectId().toHexString();
  }

  async activeCount(ndid: string): Promise<number> {
    return this.campaigns.countDocuments({ ndid, status: { $in: ACTIVE_STATUSES } });
  }

  async list(filter: { ndid?: string }, limit: number): Promise<OutreachCampaign[]> {
    const docs = await this.campaigns
      .find(filter.ndid ? { ndid: filter.ndid } : {}, { projection: { partnerIds: 0, html: 0 } })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
    return docs.map(OutreachRepository.campaign);
  }

  async get(id: string): Promise<CampaignWork | null> {
    const _id = ObjectIds.parse(id);
    const doc = _id ? await this.campaigns.findOne({ _id }) : null;
    return doc ? OutreachRepository.work(doc) : null;
  }

  private static work(doc: CampaignDoc): CampaignWork {
    return { ...OutreachRepository.campaign(doc), partnerIds: doc.partnerIds, cursor: doc.cursor, html: doc.html ?? null };
  }

  /** Claims the oldest campaign that is due (or a running one whose runner died). */
  async claimNext(token: string, now: Date): Promise<CampaignWork | null> {
    const stale = new Date(now.getTime() - CAMPAIGN_STALE_MS);
    const doc = await this.campaigns.findOneAndUpdate(
      {
        $or: [
          { status: "queued" },
          { status: "paused", pausedUntil: { $lte: now } },
          { status: "running", heartbeatAt: { $lt: stale } },
        ],
      },
      { $set: { status: "running", claimToken: token, heartbeatAt: now, pausedUntil: null } },
      { sort: { createdAt: 1 }, returnDocument: "after" },
    );
    return doc ? OutreachRepository.work(doc) : null;
  }

  /** Saves progress; false when the claim was lost (cancelled, or taken by another runner). */
  async progress(
    id: string,
    token: string,
    change: { cursor: number; sent: number; failed: number; skipped: number },
    now: Date,
  ): Promise<boolean> {
    const res = await this.campaigns.updateOne(
      { _id: new Types.ObjectId(id), claimToken: token, status: "running" },
      {
        $set: { cursor: change.cursor, heartbeatAt: now },
        $inc: { sent: change.sent, failed: change.failed, skipped: change.skipped },
      },
    );
    return res.matchedCount === 1;
  }

  async pause(id: string, token: string, until: Date, error: string): Promise<void> {
    await this.campaigns.updateOne(
      { _id: new Types.ObjectId(id), claimToken: token },
      { $set: { status: "paused", pausedUntil: until, lastError: error, claimToken: null } },
    );
  }

  async release(id: string, token: string): Promise<void> {
    await this.campaigns.updateOne(
      { _id: new Types.ObjectId(id), claimToken: token, status: "running" },
      { $set: { status: "queued", claimToken: null } },
    );
  }

  async finish(id: string, token: string, status: "done" | "failed", refunded: number, error: string | null, now: Date) {
    await this.campaigns.updateOne(
      { _id: new Types.ObjectId(id), claimToken: token },
      { $set: { status, finishedAt: now, claimToken: null, lastError: error }, $inc: { creditsRefunded: refunded } },
    );
  }

  /** The client stops a campaign that has not finished. Returns it, or null. */
  async cancel(id: string, ndid: string | null, now: Date): Promise<(OutreachCampaign & { cursor: number }) | null> {
    const _id = ObjectIds.parse(id);
    if (!_id) return null;
    const doc = await this.campaigns.findOneAndUpdate(
      { _id, ...(ndid ? { ndid } : {}), status: { $in: ACTIVE_STATUSES } },
      { $set: { status: "cancelled", finishedAt: now, claimToken: null } },
      { returnDocument: "after", projection: { partnerIds: 0, html: 0 } },
    );
    return doc ? { ...OutreachRepository.campaign(doc), cursor: doc.cursor } : null;
  }

  async addRefund(id: string, credits: number, rupees = 0): Promise<void> {
    await this.campaigns.updateOne({ _id: new Types.ObjectId(id) }, { $inc: { creditsRefunded: credits, rupeesRefunded: rupees } });
  }

  /** Claims one partner of one campaign before sending; false when it was already handled. */
  async claimRecipient(campaignId: string, partnerId: string, ndid: string, channel: Channel, now: Date): Promise<boolean> {
    try {
      await this.log.insertOne({
        _id: new Types.ObjectId(),
        campaignId,
        partnerId,
        ndid,
        channel,
        status: "sending",
        error: null,
        at: now,
      });
      return true;
    } catch (err) {
      if ((err as { code?: number }).code === 11000) return false;
      throw err;
    }
  }

  async markRecipient(campaignId: string, partnerId: string, status: LogDoc["status"], error: string | null): Promise<void> {
    await this.log.updateOne({ campaignId, partnerId }, { $set: { status, error } });
  }

  private static campaign(d: Partial<CampaignDoc> & { _id: Types.ObjectId }): OutreachCampaign {
    return {
      id: d._id.toHexString(),
      ndid: d.ndid!,
      channel: d.channel!,
      createdBy: d.createdBy!,
      subject: d.subject ?? null,
      message: d.message ?? null,
      template: d.template ?? null,
      design: Boolean(d.design),
      audience: d.audience ?? null,
      recipients: d.recipients ?? 0,
      status: d.status ?? "queued",
      sent: d.sent ?? 0,
      failed: d.failed ?? 0,
      skipped: d.skipped ?? 0,
      creditsPerMessage: d.creditsPerMessage ?? 0,
      creditsCharged: d.creditsCharged ?? 0,
      creditsRefunded: d.creditsRefunded ?? 0,
      hid: d.hid ?? null,
      rupeesPerMessage: d.rupeesPerMessage ?? 0,
      rupeesCharged: d.rupeesCharged ?? 0,
      rupeesRefunded: d.rupeesRefunded ?? 0,
      pausedUntil: d.pausedUntil ?? null,
      lastError: d.lastError ?? null,
      createdAt: d.createdAt!,
      finishedAt: d.finishedAt ?? null,
    };
  }
}
