import mongoose from "mongoose";

import type { ReportSettings, ReportSettingsPort } from "../types/report-settings.types.js";

/** gian's document (services/dashboardReport/dashboardReportStore.ts DashboardReportSettings). */
interface ReportSettingsDocument {
  ndid: string;
  hid: string;
  monthly?: boolean;
  emails?: string[] | null;
  sections?: string[] | null;
  updatedAt?: Date;
  updatedBy?: string | null;
}

/**
 * dashboard_report_settings, the raw collection: one document per (ndid, hid), unique index
 * made by gian. Only `monthly`, `emails`, `updatedAt` and `updatedBy` are written here.
 */
export class ReportSettingsRepository implements ReportSettingsPort {
  private get collection() {
    return mongoose.connection.collection<ReportSettingsDocument>("dashboard_report_settings");
  }

  async list(ndid: string, hids: string[]): Promise<ReportSettings[]> {
    if (hids.length === 0) return [];
    const docs = await this.collection.find({ ndid, hid: { $in: hids } }, { maxTimeMS: 5_000 }).toArray();
    const byHid = new Map(docs.map((doc) => [doc.hid, doc]));
    return hids.map((hid) => ReportSettingsRepository.toSettings(hid, byHid.get(hid) ?? null));
  }

  async save(
    ndid: string,
    hid: string,
    input: { monthly: boolean; emails: string[] | null },
    by: string,
  ): Promise<ReportSettings> {
    const doc = await this.collection.findOneAndUpdate(
      { ndid, hid },
      { $set: { monthly: input.monthly, emails: input.emails, updatedAt: new Date(), updatedBy: by }, $setOnInsert: { ndid, hid } },
      { upsert: true, returnDocument: "after" },
    );
    return ReportSettingsRepository.toSettings(hid, doc);
  }

  static toSettings(hid: string, doc: ReportSettingsDocument | null): ReportSettings {
    const emails = Array.isArray(doc?.emails)
      ? doc.emails.filter((e): e is string => typeof e === "string" && e.trim() !== "")
      : null;
    return {
      hid,
      saved: Boolean(doc),
      monthly: doc?.monthly !== false,
      emails: emails && emails.length > 0 ? emails : null,
      updatedAt: doc?.updatedAt ? new Date(doc.updatedAt).toISOString() : null,
      updatedBy: doc?.updatedBy ?? null,
    };
  }
}
