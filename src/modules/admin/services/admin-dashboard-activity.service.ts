import type { ProfilesPort } from "../../profiles/index.js";
import type { NewActivityEntry } from "../../team/index.js";
import type { AdminAuditService } from "./admin-audit.service.js";

/**
 * What an Eazotel staff member did inside a client's hotel dashboard after "Open dashboard":
 * every change, opened lead or chat the dashboard reports (team module, POST /team/activity)
 * becomes one `client.dashboard_action` line in the audit log, under the staff member's name,
 * so the console's Activity page shows it next to "Opened the dashboard of …".
 * The switch-in token names the staff member (`act`), so the browser cannot claim to be someone else.
 */
export class AdminDashboardActivityService {
  constructor(
    private readonly audit: AdminAuditService,
    private readonly profiles: Pick<ProfilesPort, "findByNdid">,
  ) {}

  async record(
    staff: { id: string; email: string },
    account: { ndid: string; email: string },
    lines: NewActivityEntry[],
  ): Promise<void> {
    if (lines.length === 0) return;
    const hotelName = (await this.profiles.findByNdid(account.ndid).catch(() => null))?.hotelName ?? null;
    for (const line of lines) {
      await this.audit.record({
        action: "client.dashboard_action",
        actorId: staff.id,
        actorEmail: staff.email,
        targetId: account.ndid,
        targetEmail: account.email,
        details: {
          // the browser's own keys first, so ours can't be overwritten
          ...(line.details ?? {}),
          hotelName,
          event: line.action,
          summary: line.summary,
          hid: line.hid,
          at: (line.at ?? new Date()).toISOString(),
        },
        ip: line.ip,
      });
    }
  }
}
