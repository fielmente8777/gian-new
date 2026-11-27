import type { AppModule } from "../../shared/module/app-module.js";
import { HotelNotificationsRepository } from "./repositories/hotel-notifications.repository.js";
import { ReportSettingsRepository } from "./repositories/report-settings.repository.js";
import type { HotelNotificationsPort } from "./types/hotel-notifications.types.js";
import type { ReportSettingsPort } from "./types/report-settings.types.js";

/**
 * A property's own lead alerts (email and WhatsApp, per lead source): the settings the hotel
 * edits in its dashboard and gian reads for every lead. See the README in this folder.
 */
export class HotelNotificationsModule implements AppModule {
  readonly name = "hotel-notifications";
  readonly port: HotelNotificationsPort;
  /** the monthly dashboard report email (dashboard_report_settings) */
  readonly reports: ReportSettingsPort;

  constructor(store?: HotelNotificationsPort, reports?: ReportSettingsPort) {
    this.port = store ?? new HotelNotificationsRepository();
    this.reports = reports ?? new ReportSettingsRepository();
  }
}
