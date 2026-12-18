import type { ClientState } from "./admin-client-states.service.js";
import type {
  HotelNotificationsPort,
  PropertyAlerts,
  ReportSettings,
  ReportSettingsPort,
} from "../../hotel-notifications/index.js";
import { SubscriptionRule, type SubscriptionsPort } from "../../subscriptions/index.js";
import type { UsersPort } from "../../users/index.js";
import { PhoneNumbers } from "../../../shared/utils/phone-numbers.js";
import { PropertyNotFoundError } from "../errors/admin.errors.js";
import type { AdminRecord } from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";
import type { AdminClientsService } from "./admin-clients.service.js";

/** Where a suggested address or number comes from, shown as a small tag in the console. */
export type ContactSource = "hotel" | "owner" | "team" | "alerts" | "report";

export interface ContactSuggestion {
  /** "reservas@hotel.com" or "+919876543210" */
  value: string;
  /** "Hotel email", "Riya (team)" */
  label: string;
  source: ContactSource;
}

export interface ClientContacts {
  hotelName: string | null;
  emails: ContactSuggestion[];
  phones: ContactSuggestion[];
}

/** What can be wrong with a property's report or WhatsApp alerts, for "Needs attention". */
export type SetupIssue =
  | "report_off"
  | "report_no_recipient"
  | "whatsapp_no_number"
  | "whatsapp_off"
  | "alerts_not_saved";

/** One property's report and WhatsApp alert setup, as one row of the setup screen. */
export interface PropertySetup {
  hid: string;
  name: string | null;
  report: ReportSettings & {
    sendsTo: string[];
    /** true when next month's report will be emailed: active subscription, on, someone to send to */
    willSend: boolean;
  };
  /** every source as saved (or the defaults): the screen edits and saves them whole */
  alerts: PropertyAlerts;
  /** the hotel phone plus every extra number on any source, each once */
  whatsappNumbers: string[];
  /** how many of the 5 lead sources send a WhatsApp alert */
  whatsappSourcesOn: number;
  issues: SetupIssue[];
}

/**
 * The client's subscription as the monthly report sees it: active (trials count, and one
 * ending soon), ended (or cancelled), stopped by staff, or none at all. Only active ones get
 * the report (gian DashboardReportService.runMonthly, ClientServices.hasActiveSubscription).
 */
export type SubscriptionStatus = "active" | "ended" | "stopped" | "none";

/** Which clients the setup screen shows. */
export type SetupStatusFilter = "all" | "active" | "inactive" | "test";

export interface ClientSetup {
  ndid: string;
  subscription: { status: SubscriptionStatus; endDate: string | null; planName: string | null };
  /** an Eazotel test account (owner logs in with an Eazotel email) */
  test: boolean;
  hotelName: string | null;
  hotelEmail: string | null;
  hotelPhone: string | null;
  /** where campaign/marketing mail goes; edited on the setup screen too */
  marketingEmail: string | null;
  ownerEmail: string | null;
  properties: PropertySetup[];
}

export interface ClientSetupPage {
  items: ClientSetup[];
  nextCursor: string | null;
  /** clients looked at for this page (with onlyIssues, some had nothing to show) */
  scanned: number;
}

export interface ClientReportSettingsView {
  /** who gets the report when no one is chosen (gian's defaults) */
  defaultEmails: string[];
  properties: (ReportSettings & { name: string | null })[];
}

const EMAIL = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+$/;

/**
 * What staff need to set a client's alerts and reports without opening the hotel's own
 * dashboard: the client's own email addresses and WhatsApp numbers to suggest (hotel profile,
 * account holder, team, numbers already used in its alerts and reports), and the monthly
 * dashboard report email. Same scope rules as the clients screens: a client or property
 * outside someone's properties answers "not found".
 */
export class AdminClientContactsService {
  constructor(
    private readonly clients: Pick<AdminClientsService, "get" | "list">,
    private readonly users: Pick<UsersPort, "listByNdid" | "findOwnerByNdid">,
    private readonly notifications: Pick<HotelNotificationsPort, "list">,
    private readonly reports: ReportSettingsPort,
    private readonly audit: AdminAuditService,
    private readonly subscriptions: Pick<SubscriptionsPort, "findByNdid"> = { findByNdid: async () => null },
  ) {}

  async contacts(admin: AdminRecord, ndid: string): Promise<ClientContacts> {
    const { profile, owner } = await this.clients.get(admin, ndid);
    const hids = profile.properties.map((p) => p.hid);
    const [team, alerts, reports] = await Promise.all([
      this.users.listByNdid(profile.ndid).catch(() => []),
      this.notifications.list(profile.ndid, hids).catch(() => []),
      this.reports.list(profile.ndid, hids).catch(() => []),
    ]);

    const list = new AdminClientContactsService.Collector();
    list.email(profile.hotelEmail, "Hotel email", "hotel");
    list.email(profile.marketingEmail, "Marketing email", "hotel");
    list.phone(profile.hotelPhone, "Hotel phone", "hotel");
    if (owner) {
      const name = owner.name ? `${owner.name} (account holder)` : "Account holder";
      list.email(owner.email, name, "owner");
      list.phone(owner.phone, name, "owner");
    }
    for (const user of team.filter((u) => u.isActive)) {
      const name = (user.displayName || user.userName || "").trim();
      const label = name ? `${name} (team)` : "Team member";
      list.email(user.email, label, "team");
      list.phone(user.phone, label, "team");
    }
    for (const property of alerts) {
      for (const source of Object.values(property.sources)) {
        source.emails.forEach((e) => list.email(e, "Used in lead alerts", "alerts"));
        source.phones.forEach((p) => list.phone(p, "Used in lead alerts", "alerts"));
      }
    }
    for (const r of reports) r.emails?.forEach((e) => list.email(e, "Gets the monthly report", "report"));

    return { hotelName: profile.hotelName, emails: list.emails, phones: list.phones };
  }

  async getReportSettings(admin: AdminRecord, ndid: string): Promise<ClientReportSettingsView> {
    const { profile, owner } = await this.clients.get(admin, ndid);
    const saved = await this.reports.list(
      profile.ndid,
      profile.properties.map((p) => p.hid),
    );
    return {
      defaultEmails: AdminClientContactsService.defaults(profile.hotelEmail, owner?.email ?? null),
      properties: saved.map((s) => ({ ...s, name: profile.properties.find((p) => p.hid === s.hid)?.name ?? null })),
    };
  }

  /** Saves one property's monthly report email. Logs only what changed. */
  async saveReportSettings(
    admin: AdminRecord,
    ndid: string,
    hid: string,
    input: { monthly: boolean; emails: string[] },
    ip?: string,
  ): Promise<ClientReportSettingsView> {
    const { profile } = await this.clients.get(admin, ndid);
    const property = profile.properties.find((p) => p.hid === hid);
    if (!property) throw new PropertyNotFoundError();

    const [before] = await this.reports.list(profile.ndid, [hid]);
    const emails = input.emails.length ? [...new Set(input.emails)] : null;
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    if (before!.monthly !== input.monthly) changes.monthly = { from: before!.monthly, to: input.monthly };
    if (JSON.stringify(before!.emails) !== JSON.stringify(emails)) changes.emails = { from: before!.emails, to: emails };

    if (Object.keys(changes).length > 0 || !before!.saved) {
      await this.reports.save(profile.ndid, hid, { monthly: input.monthly, emails }, `admin:${admin.email}`);
      await this.audit.record({
        action: "client.report_settings_changed",
        actorId: admin.id,
        actorEmail: admin.email,
        targetId: profile.ndid,
        targetEmail: profile.hotelEmail,
        changes,
        details: { hotelName: profile.hotelName, hid, property: property.name },
        ip,
      });
    }
    return this.getReportSettings(admin, ndid);
  }

  /** clients looked at per request at most, when only the ones with issues are wanted */
  static SCAN_LIMIT = 200;

  /**
   * Every client's report and WhatsApp alert setup, a page at a time (real hotels only, within
   * the person's properties). `onlyIssues` keeps the properties with something to fix, reading
   * at most SCAN_LIMIT clients per request; `nextCursor` carries on from there.
   */
  async setupPage(
    admin: AdminRecord,
    query: {
      limit: number;
      after?: string;
      search?: string;
      onlyIssues?: boolean;
      status?: SetupStatusFilter;
      /** the subscription-state box picked above the list */
      state?: ClientState;
    },
  ): Promise<ClientSetupPage> {
    const status = query.status ?? "all";
    const test = status === "test";
    // filtering after reading: read in batches, at most SCAN_LIMIT clients per request
    const filtering = Boolean(query.onlyIssues) || status === "active" || status === "inactive";
    const items: ClientSetup[] = [];
    let after = query.after;
    let scanned = 0;
    let nextCursor: string | null = null;
    do {
      const batch = filtering ? 50 : query.limit;
      const page = await this.clients.list(admin, {
        limit: batch,
        after,
        search: query.search,
        kind: test ? "test" : "clients",
        ...(query.state ? { state: query.state } : {}),
      });
      for (const profile of page.items) {
        scanned += 1;
        after = profile.ndid;
        const setup = await this.setupOf(profile, test);
        const active = setup.subscription.status === "active";
        if ((status === "active" && !active) || (status === "inactive" && active)) continue;
        const kept = query.onlyIssues
          ? { ...setup, properties: setup.properties.filter((p) => p.issues.length > 0) }
          : setup;
        if (kept.properties.length > 0 || !query.onlyIssues) items.push(kept);
        if (items.length >= query.limit) break;
      }
      const stoppedEarly = items.length >= query.limit && after !== page.items.at(-1)?.ndid;
      nextCursor = stoppedEarly || page.nextCursor ? (after ?? null) : null;
      if (!page.nextCursor) break;
    } while (filtering && items.length < query.limit && scanned < AdminClientContactsService.SCAN_LIMIT);
    return { items, nextCursor, scanned };
  }

  /** The subscription as the monthly report sees it (same rule as gian's hasActiveSubscription). */
  static subscriptionStatus(
    subscription: Awaited<ReturnType<SubscriptionsPort["findByNdid"]>>,
    now = new Date(),
  ): SubscriptionStatus {
    if (!subscription) return "none";
    const state = SubscriptionRule.state(subscription, now);
    return state === "active" || state === "ending" ? "active" : state;
  }

  private async setupOf(
    profile: Awaited<ReturnType<AdminClientsService["list"]>>["items"][number],
    test: boolean,
  ): Promise<ClientSetup> {
    const hids = profile.properties.map((p) => p.hid);
    const [owner, alerts, reports, subscription] = await Promise.all([
      this.users.findOwnerByNdid(profile.ndid).catch(() => null),
      this.notifications.list(profile.ndid, hids),
      this.reports.list(profile.ndid, hids),
      this.subscriptions.findByNdid(profile.ndid).catch(() => null),
    ]);
    const defaults = AdminClientContactsService.defaults(profile.hotelEmail, owner?.email ?? null);
    const status = AdminClientContactsService.subscriptionStatus(subscription);
    return {
      ndid: profile.ndid,
      test,
      subscription: {
        status,
        endDate: subscription?.endDate ? subscription.endDate.toISOString() : null,
        planName: profile.plan?.name ?? null,
      },
      hotelName: profile.hotelName,
      hotelEmail: profile.hotelEmail,
      hotelPhone: profile.hotelPhone,
      marketingEmail: profile.marketingEmail ?? null,
      ownerEmail: owner?.email ?? null,
      properties: profile.properties.map((property, i) =>
        AdminClientContactsService.propertySetup(
          property.hid,
          property.name,
          reports[i]!,
          alerts[i]!,
          defaults,
          profile.hotelPhone,
          status === "active",
        ),
      ),
    };
  }

  /** One property's row: who gets what, and what is wrong with it. */
  static propertySetup(
    hid: string,
    name: string | null,
    report: ReportSettings,
    alerts: PropertyAlerts,
    defaultEmails: string[],
    hotelPhone: string | null,
    activeSubscription = true,
  ): PropertySetup {
    const sources = Object.values(alerts.sources);
    const numbers = new AdminClientContactsService.Collector();
    numbers.phone(hotelPhone, "Hotel phone", "hotel");
    for (const s of sources) s.phones.forEach((p) => numbers.phone(p, "Alerts", "alerts"));
    const whatsappSourcesOn = sources.filter((s) => s.whatsapp).length;
    const sendsTo = report.emails ?? defaultEmails;

    const issues: SetupIssue[] = [];
    if (!report.monthly) issues.push("report_off");
    else if (sendsTo.length === 0) issues.push("report_no_recipient");
    if (numbers.phones.length === 0) issues.push("whatsapp_no_number");
    if (whatsappSourcesOn === 0) issues.push("whatsapp_off");
    if (!alerts.saved) issues.push("alerts_not_saved");

    return {
      hid,
      name,
      report: { ...report, sendsTo, willSend: activeSubscription && report.monthly && sendsTo.length > 0 },
      alerts,
      whatsappNumbers: numbers.phones.map((p) => p.value),
      whatsappSourcesOn,
      issues,
    };
  }

  /** gian's defaults when no one is chosen: the hotel email and the account holder */
  static defaults(hotelEmail: string | null, ownerEmail: string | null): string[] {
    return [...new Set([hotelEmail, ownerEmail].map((e) => e?.trim().toLowerCase()).filter((e): e is string => Boolean(e)))];
  }

  /** Suggestions in the order added, each address / number once (numbers compared as digits). */
  static Collector = class {
    readonly emails: ContactSuggestion[] = [];
    readonly phones: ContactSuggestion[] = [];

    email(value: unknown, label: string, source: ContactSource): void {
      const email = typeof value === "string" ? value.trim().toLowerCase() : "";
      if (!EMAIL.test(email) || this.emails.some((s) => s.value === email)) return;
      this.emails.push({ value: email, label, source });
    }

    phone(value: unknown, label: string, source: ContactSource): void {
      const international = PhoneNumbers.international(value);
      if (!international || this.phones.some((s) => s.value === international)) return;
      this.phones.push({ value: international, label, source });
    }
  };
}
