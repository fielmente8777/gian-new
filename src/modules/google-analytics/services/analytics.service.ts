import type { DateRange } from "../../../integrations/google-analytics/google-reports.client.js";
import type { AuthContext } from "../../auth/index.js";
import { GoogleNotConnectedError } from "../errors/google-analytics.errors.js";
import type { AnalyticsConnection, ConnectionStore } from "../types/google-analytics.types.js";
import { ANALYTICS_REPORTS, type ReportName, type ReportResult } from "./analytics-reports.js";
import type { GoogleAccess } from "./google-access.js";
import type { PropertyAccess } from "./property-access.js";
import type { ReportCache } from "./report-cache.js";

/** The property's Google Analytics numbers. */
export class AnalyticsService {
  constructor(
    private readonly google: GoogleAccess,
    private readonly access: PropertyAccess,
    private readonly connections: ConnectionStore,
    private readonly cache: ReportCache,
  ) {}

  async report<N extends ReportName>(
    ctx: AuthContext,
    hid: string,
    name: N,
    range: DateRange,
  ): Promise<{ connection: AnalyticsConnection; result: ReportResult<N> }> {
    const connection = await this.connections.find(await this.access.read(ctx, hid));
    if (!connection) throw new GoogleNotConnectedError();
    const { specs, read } = ANALYTICS_REPORTS[name];
    const { email, propertyId } = connection;
    const rows = await this.cache.get(["analytics", email, propertyId, name, range.startDate, range.endDate], () =>
      this.google.use(email, (api, token) => api.reports(token, propertyId, range, specs)),
    );
    return { connection, result: read(rows) as ReportResult<N> };
  }
}
