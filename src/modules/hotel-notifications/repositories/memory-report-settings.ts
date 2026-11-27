import type { ReportSettings, ReportSettingsPort } from "../types/report-settings.types.js";

/** dashboard_report_settings in memory, for tests. */
export class MemoryReportSettings implements ReportSettingsPort {
  private readonly saved = new Map<string, ReportSettings>();

  async list(ndid: string, hids: string[]): Promise<ReportSettings[]> {
    return hids.map(
      (hid) =>
        this.saved.get(`${ndid}|${hid}`) ?? { hid, saved: false, monthly: true, emails: null, updatedAt: null, updatedBy: null },
    );
  }

  async save(ndid: string, hid: string, input: { monthly: boolean; emails: string[] | null }, by: string): Promise<ReportSettings> {
    const row: ReportSettings = {
      hid,
      saved: true,
      monthly: input.monthly,
      emails: input.emails?.length ? input.emails : null,
      updatedAt: new Date().toISOString(),
      updatedBy: by,
    };
    this.saved.set(`${ndid}|${hid}`, row);
    return row;
  }
}
