import type { ProfilesPort } from "../../profiles/index.js";
import type {
  EmailCheckSettingsRepository,
  MailboxCheckSettingsRecord,
  MailboxCheckUsage,
} from "../repositories/email-check-settings.repository.js";
import type { AdminRecord, AuditChanges } from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";

/** Amazon SES email validation (GetEmailAddressInsights), per address (AWS pricing page, 2026-11) */
export const PRICE_PER_CHECK_USD = 0.01;
/** gian's own defaults, used while nothing is saved here */
const DEFAULT_PER_CLIENT = 5_000;
const DEFAULT_TOTAL = 20_000;
const RUNS_SHOWN = 10;

export interface MailboxCheckSettingsView {
  enabled: boolean;
  /** false = never saved in the console: gian follows its MAILBOX_CHECK setting (off by default) */
  savedHere: boolean;
  dailyMaxPerClient: number;
  dailyMaxTotal: number;
  pricePerCheckUsd: number;
  updatedAt: Date | null;
  updatedBy: string | null;
}

export interface UsageView extends MailboxCheckUsage {
  costUsd: number;
}

export interface EmailChecksView {
  mailboxCheck: MailboxCheckSettingsView;
  usage: { today: UsageView; month: UsageView };
  runs: {
    ndid: string;
    hotelName: string | null;
    status: string;
    checked: number;
    total: number;
    missing: number;
    costUsd: number;
    startedAt: Date;
  }[];
}

export interface EmailChecksChanges {
  enabled?: boolean | undefined;
  dailyMaxPerClient?: number | undefined;
  dailyMaxTotal?: number | undefined;
}

/**
 * The console's "Email checks" page: switches gian's paid "Check mailboxes" (Amazon asks whether
 * each address still has a mailbox, US$0.01 each) on or off, sets its daily limits, and shows
 * what it has cost. Company-wide, so it needs email_checks.manage (super admins have it). Every
 * change is logged (email_checks.settings_changed).
 */
export class AdminEmailChecksService {
  constructor(
    private readonly store: EmailCheckSettingsRepository,
    private readonly profiles: ProfilesPort,
    private readonly audit: AdminAuditService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  static cost(checked: number): number {
    return Math.round(checked * PRICE_PER_CHECK_USD * 100) / 100;
  }

  private static settingsView(record: MailboxCheckSettingsRecord): MailboxCheckSettingsView {
    return {
      enabled: record.enabled ?? false,
      savedHere: record.enabled !== null,
      dailyMaxPerClient: record.dailyMaxPerClient ?? DEFAULT_PER_CLIENT,
      dailyMaxTotal: record.dailyMaxTotal ?? DEFAULT_TOTAL,
      pricePerCheckUsd: PRICE_PER_CHECK_USD,
      updatedAt: record.updatedAt,
      updatedBy: record.updatedBy,
    };
  }

  async view(): Promise<EmailChecksView> {
    const now = this.now();
    const dayStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [record, today, month, latest] = await Promise.all([
      this.store.get(),
      this.store.usageSince(dayStart),
      this.store.usageSince(monthStart),
      this.store.latestRuns(RUNS_SHOWN),
    ]);
    const names = new Map<string, string | null>();
    for (const ndid of new Set(latest.map((r) => r.ndid))) {
      names.set(ndid, (await this.profiles.findByNdid(ndid).catch(() => null))?.hotelName ?? null);
    }
    return {
      mailboxCheck: AdminEmailChecksService.settingsView(record),
      usage: {
        today: { ...today, costUsd: AdminEmailChecksService.cost(today.checked) },
        month: { ...month, costUsd: AdminEmailChecksService.cost(month.checked) },
      },
      runs: latest.map((r) => ({
        ...r,
        hotelName: names.get(r.ndid) ?? null,
        costUsd: AdminEmailChecksService.cost(r.checked),
      })),
    };
  }

  async save(admin: AdminRecord, changes: EmailChecksChanges, ip?: string | null): Promise<EmailChecksView> {
    const before = AdminEmailChecksService.settingsView(await this.store.get());
    const next: Record<string, boolean | number> = {};
    const audit: AuditChanges = {};
    for (const key of ["enabled", "dailyMaxPerClient", "dailyMaxTotal"] as const) {
      const value = changes[key];
      if (value === undefined) continue;
      next[key] = value;
      if (before[key] !== value) audit[key] = { from: before[key], to: value };
    }
    // the first save also fixes the switch, so gian stops following its server setting
    if (next.enabled === undefined && !before.savedHere) next.enabled = before.enabled;
    if (Object.keys(next).length) {
      await this.store.save(next, admin.email, this.now());
      if (Object.keys(audit).length) {
        await this.audit.record({
          action: "email_checks.settings_changed",
          actorId: admin.id,
          actorEmail: admin.email,
          changes: audit,
          details: { feature: "mailbox_check", pricePerCheckUsd: PRICE_PER_CHECK_USD },
          ip: ip ?? null,
        });
      }
    }
    return this.view();
  }
}
