import mongoose from "mongoose";

/**
 * gian's paid "Check mailboxes" (Amazon SES email validation, US$0.01 an address), switched and
 * limited from the console. The settings live in a collection gian reads every 30 s
 * (gian src/services/emailHealth/mailboxCheck.ts); gian writes the runs. The names are pinned to
 * what gian uses: change both together.
 */
const SETTINGS = "email_marketing_settings";
const SETTINGS_ID = "mailbox_check";
const JOBS = "email_mailbox_jobs";

export interface MailboxCheckSettingsRecord {
  /** null = never saved here (gian then follows its MAILBOX_CHECK setting, off by default) */
  enabled: boolean | null;
  dailyMaxPerClient: number | null;
  dailyMaxTotal: number | null;
  updatedAt: Date | null;
  updatedBy: string | null;
}

export interface MailboxCheckUsage {
  /** addresses Amazon was asked about */
  checked: number;
  /** of those, mailboxes that don't exist */
  missing: number;
  runs: number;
}

export interface MailboxCheckRun {
  ndid: string;
  status: string;
  checked: number;
  total: number;
  missing: number;
  startedAt: Date;
}

interface SettingsDoc {
  _id: string;
  enabled?: boolean;
  dailyMaxPerClient?: number;
  dailyMaxTotal?: number;
  updatedAt?: Date;
  updatedBy?: string;
}

export class EmailCheckSettingsRepository {
  private settings() {
    return mongoose.connection.collection<SettingsDoc>(SETTINGS);
  }

  async get(): Promise<MailboxCheckSettingsRecord> {
    const doc = await this.settings().findOne({ _id: SETTINGS_ID });
    return {
      enabled: typeof doc?.enabled === "boolean" ? doc.enabled : null,
      dailyMaxPerClient: typeof doc?.dailyMaxPerClient === "number" ? doc.dailyMaxPerClient : null,
      dailyMaxTotal: typeof doc?.dailyMaxTotal === "number" ? doc.dailyMaxTotal : null,
      updatedAt: doc?.updatedAt ?? null,
      updatedBy: doc?.updatedBy ?? null,
    };
  }

  async save(
    changes: Partial<Pick<SettingsDoc, "enabled" | "dailyMaxPerClient" | "dailyMaxTotal">>,
    by: string,
    at: Date,
  ): Promise<MailboxCheckSettingsRecord> {
    await this.settings().updateOne(
      { _id: SETTINGS_ID },
      { $set: { ...changes, updatedAt: at, updatedBy: by } },
      { upsert: true },
    );
    return this.get();
  }

  /** what was checked since `since` (all clients) */
  async usageSince(since: Date): Promise<MailboxCheckUsage> {
    const [row] = await mongoose.connection
      .collection(JOBS)
      .aggregate<{ checked: number; missing: number; runs: number }>([
        { $match: { startedAt: { $gte: since } } },
        { $group: { _id: null, checked: { $sum: "$checked" }, missing: { $sum: "$missing" }, runs: { $sum: 1 } } },
      ])
      .toArray();
    return { checked: Number(row?.checked ?? 0), missing: Number(row?.missing ?? 0), runs: Number(row?.runs ?? 0) };
  }

  /** the latest runs, newest first (without their address lists) */
  async latestRuns(limit: number): Promise<MailboxCheckRun[]> {
    const docs = await mongoose.connection
      .collection(JOBS)
      .find({}, { projection: { emails: 0 } })
      .sort({ startedAt: -1 })
      .limit(limit)
      .toArray();
    return docs.map((d) => ({
      ndid: String(d.ndid ?? ""),
      status: String(d.status ?? ""),
      checked: Number(d.checked ?? 0),
      total: Number(d.total ?? 0),
      missing: Number(d.missing ?? 0),
      startedAt: d.startedAt as Date,
    }));
  }
}
