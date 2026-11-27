/**
 * A property's monthly dashboard report email: gian builds the whole-dashboard PDF on the 1st
 * of every month and emails it (gian services/dashboardReport). The hotel sets this in its
 * dashboard (Reports → Monthly email); staff set the same copy from the admin console.
 */
export interface ReportSettings {
  hid: string;
  /** false: nothing saved yet, so gian's defaults apply (on, to the hotel email + account holder) */
  saved: boolean;
  /** the monthly email; missing = on */
  monthly: boolean;
  /** who gets it; null = gian's defaults (the hotel email and the account holder) */
  emails: string[] | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

/** dashboard_report_settings, shared with gian (which owns its shape and reads it monthly). */
export interface ReportSettingsPort {
  /** One entry per hid asked for, in that order; unsaved ones carry the defaults. */
  list(ndid: string, hids: string[]): Promise<ReportSettings[]>;
  /**
   * Saves the switch and the recipients of one property, creating its document if needed.
   * Everything else gian keeps there (the report's chosen sections) stays as it was.
   */
  save(ndid: string, hid: string, input: { monthly: boolean; emails: string[] | null }, by: string): Promise<ReportSettings>;
}
