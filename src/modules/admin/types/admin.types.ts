import type { AdminAdvancedPermission, AdminRoleName } from "../constants/admin-permissions.js";

export type AdminRole = AdminRoleName;
export type AdminStatus = "active" | "disabled";

/** One property given to an admin. Several admins may hold the same property, with no limit. */
export interface AssignedProperty {
  ndid: string;
  hid: string;
}

/** A member of the Eazotel team (collection admin_users). Never a hotel account. */
export interface AdminRecord {
  id: string;
  email: string;
  name: string | null;
  role: AdminRole;
  status: AdminStatus;
  googleId: string | null;
  advancedPermissions: AdminAdvancedPermission[];
  assignedProperties: AssignedProperty[];
  lastLoginAt: Date | null;
}

export interface NewAdmin {
  email: string;
  name: string | null;
  role: AdminRole;
}

/** Someone a super admin adds from the team screen. */
export interface NewTeamMember extends NewAdmin {
  advancedPermissions: AdminAdvancedPermission[];
  assignedProperties: AssignedProperty[];
}

/** What a super admin can change on a staff member. The email never changes. */
export type TeamMemberChanges = Partial<
  Pick<AdminRecord, "name" | "role" | "status" | "advancedPermissions" | "assignedProperties">
>;

export const ADMIN_AUDIT_ACTIONS = [
  "login.denied",
  "login.code_sent",
  "login.success",
  "team.member_added",
  "team.member_updated",
  "team.invite_sent",
  "team.saved_by_script",
  "client.updated",
  "client.account_opened",
  // what a staff member did inside the client's dashboard after opening it (details.event, .summary)
  "client.dashboard_action",
  "client.deleted",
  "client.archive_purged",
  "client.trashed",
  "client.restored",
  "client.service_changed",
  "client.notifications_changed",
  "client.booking_engine_changed",
  "client.grm_request_changed",
  "client.report_settings_changed",
  "client.team_phone_changed",
  "client.owner_phone_filled",
  "client.team_member_added",
  "client.team_member_updated",
  "client.team_member_removed",
  // view-only logins (viewers module)
  "client.viewer_added",
  "client.viewer_password_reset",
  "client.viewer_access_changed",
  "client.viewer_enabled",
  "client.viewer_disabled",
  "client.viewer_removed",
  "client.team_welcome_sent",
  "subscription.paused",
  "subscription.resumed",
  "subscription.renewed",
  "subscription.expired",
  "subscription.plan_changed",
  "subscription.apps_changed",
  "billing.plan_created",
  "billing.plan_updated",
  "billing.app_created",
  "billing.app_updated",
  "billing.settings_updated",
  "billing.offer_created",
  "billing.offer_updated",
  "billing.invoice_created",
  "billing.invoice_emailed",
  "meta_page.linked",
  "client.integration_disconnected",
  "client.exotel_keys_saved",
  "client.campaign_sender_changed",
  "client.meta_sign_in_link",
  "client.business_category_changed",
  "client.business_category_from_google",
  "client.logo_from_website",
  "business_category.created",
  "business_category.updated",
  "meta_page.unlinked",
  "meta_pages.synced",
  "google_ads.connect_started",
  "google_ads.accounts_checked",
  "google_ads.disconnected",
  "google_ads.legacy_imported",
  "google_ads.legacy_turned_off",
  "google_ads.account_linked",
  "google_ads.account_unlinked",
  "google_ads.sync_requested",
  "google_ads.status_changed",
  "google_ads.budget_changed",
  "google_ads.campaign_created",
  "google_ads.lead_webhook_connected",
  "google_ads.old_copy_removed",
  "reminders.settings_updated",
  "reminders.sent",
  "billing.payment_provider_changed",
  "zoho.connect_started",
  "zoho.disconnected",
  "zoho.tax_changed",
  "zoho.customer_linked",
  "zoho.customer_unlinked",
  "zoho.invoice_created",
  "zoho.invoice_applied",
  "zoho.invoice_ignored",
  "zoho.invoice_reminded",
  "zoho.invoice_marked_sent",
  "zoho.invoice_voided",
  "zoho.invoice_written_off",
  "zoho.payment_recorded",
  "zoho.books_refreshed",
  "zoho.credit_note_created",
  "zoho.credit_note_applied",
  "zoho.credit_note_refunded",
  "zoho.credit_note_voided",
  "zoho.recurring_stopped",
  "zoho.recurring_resumed",
  "zoho.expense_added",
  "zoho.expense_deleted",
  "credits.granted",
  "credits.deducted",
  "credits.wallet_suspended",
  "credits.wallet_resumed",
  "credits.bulk_granted",
  "whatsapp.wallet_added",
  "whatsapp.wallet_removed",
  "whatsapp.prices_changed",
  "credits.pricing_changed",
  "credits.package_changed",
  "credits.settings_changed",
  "credits.openai_topup_added",
  "credits.openai_alert_tested",
  "credits.openai_topup_edited",
  "credits.payment_link_created",
  "credits.payment_link_sent",
  "credits.payment_link_cancelled",
  "trade_directory.partner_added",
  "trade_directory.partner_edited",
  "trade_directory.partner_status_changed",
  "trade_directory.partner_deleted",
  "trade_directory.partner_merged",
  "trade_directory.partners_bulk_changed",
  "trade_directory.partners_exported",
  "trade_directory.category_added",
  "trade_directory.category_edited",
  "trade_directory.import_started",
  "trade_directory.access_decided",
  "trade_directory.access_categories_changed",
  "trade_directory.outreach_cancelled",
  "email_checks.settings_changed",
  "app_asset.added",
  "app_asset.file_replaced",
  "app_asset.updated",
  "app_asset.deleted",
  "client.products_changed",
  "booking_engine.listing_changed",
] as const;
export type AdminAuditAction = (typeof ADMIN_AUDIT_ACTIONS)[number];

/** Old and new value of each field a staff action changed. */
export type AuditChanges = Record<string, { from: unknown; to: unknown }>;

/** One line of the audit log (collection admin_audit_logs). Lines are only ever added. */
export interface AdminAuditEntry {
  id: string;
  action: AdminAuditAction;
  /** Null when nobody is signed in yet, such as a refused login. */
  actorId: string | null;
  actorEmail: string | null;
  targetId: string | null;
  targetEmail: string | null;
  changes: AuditChanges | null;
  /** Anything else worth keeping, such as why a login was refused. */
  details: Record<string, unknown> | null;
  ip: string | null;
  at: Date;
}

export type NewAdminAuditEntry = Pick<AdminAuditEntry, "action"> &
  Partial<Omit<AdminAuditEntry, "id" | "action" | "at" | "ip">> & { ip?: string | null | undefined };

export interface AdminAuditQuery {
  limit: number;
  /** Id of the last entry already shown; returns older ones. */
  before?: string;
  action?: AdminAuditAction;
  /** Entries where this person acted or was acted on. */
  email?: string;
  /** Leave out entries where any of these acted or were acted on (the tech team, for non-tech viewers). */
  hideEmails?: string[];
}

export interface AdminAuditPage {
  items: AdminAuditEntry[];
  /** Pass as `before` for the next page. Null when there is nothing older. */
  nextCursor: string | null;
}

/** One property of the client an audit line is about. */
export interface AuditClientProperty {
  hid: string;
  name: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
}

/**
 * The client an audit line is about, looked up when the line is opened:
 *   live     the client exists today (its current properties)
 *   deleted  the client was deleted; found in the deletion archive
 *   unknown  neither: only what the line itself recorded
 */
export interface AuditClient {
  ndid: string;
  status: "live" | "deleted" | "unknown";
  hotelName: string | null;
  hotelEmail: string | null;
  properties: AuditClientProperty[];
  deletion: {
    deletionId: string | null;
    deletedAt: Date | null;
    by: string | null;
    reason: string | null;
    /** records removed from the live collections and copied to the archive */
    total: number;
    /** copies still kept in the archive (deleted_client_records) today; 0 once purged */
    archived: number;
    /** when the archive was deleted for good, and by whom; null while it is kept */
    archivePurgedAt: Date | null;
    archivePurgedBy: string | null;
  } | null;
}

/**
 * One time a subscription got a new period: a staff renewal (the console's Renew button, from
 * the activity log) or a paid purchase / renewal (from the payments).
 */
export interface SubscriptionRenewal {
  /** when it was renewed: the click, or when the payment was applied */
  at: Date;
  source: "staff" | "payment";
  /** staff: renew; payment: new | renew | change | auto_renew (null for gian's older checkout) */
  kind: string | null;
  /** staff email; for a payment, who made the payment link (null = the hotel paid itself) */
  by: string | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  /** the end date before a staff renewal */
  previousEnd: Date | null;
  plan: string | null;
  months: number | null;
  note: string | null;
  orderId: string | null;
}

/** What is left of a deleted client, checked across the whole database. */
export interface DeletionLeftovers {
  deletionId: string;
  ndid: string;
  hotelName: string | null;
  /** records still in the live collections under this ndid (should be none) */
  live: { collections: { collection: string; count: number }[]; total: number };
  /** copies kept in the archive (deleted_client_records) */
  archived: number;
}

/** One audit line with the client behind it (null when the line isn't about a client). */
export interface AdminAuditDetail {
  entry: AdminAuditEntry;
  client: AuditClient | null;
}

/** One login waiting for its email code. Only a hash of the code is kept. */
export interface OtpChallenge {
  id: string;
  adminId: string;
  /** the Google account that started this login; linked to the admin once the code is right */
  googleSub: string;
  codeHash: string;
  attempts: number;
  sends: number;
  lastSentAt: Date;
  expiresAt: Date;
  consumedAt: Date | null;
}

export type NewOtpChallenge = Omit<OtpChallenge, "attempts" | "sends" | "consumedAt">;

export interface OtpCodeReplacement {
  codeHash: string;
  lastSentAt: Date;
  expiresAt: Date;
}

// ── ports: implemented by the mongoose repositories, faked in tests ──────────

export interface AdminUserStore {
  findById(id: string): Promise<AdminRecord | null>;
  findByEmail(email: string): Promise<AdminRecord | null>;
  recordLogin(id: string, googleId: string, at: Date): Promise<void>;
  list(): Promise<AdminRecord[]>;
  /** Null when the email is already on the team. */
  create(member: NewTeamMember): Promise<AdminRecord | null>;
  update(id: string, changes: TeamMemberChanges): Promise<AdminRecord | null>;
  countActiveSuperAdmins(): Promise<number>;
}

export interface AdminAuditStore {
  create(entry: NewAdminAuditEntry, at: Date): Promise<void>;
  list(query: AdminAuditQuery): Promise<AdminAuditPage>;
  findById(id: string): Promise<AdminAuditEntry | null>;
  /** Lines about one client (targetId = ndid) with these actions, newest first. */
  /** Lines about one target, newest first. actions null = every action; before = only lines older than this time. */
  listForTarget(
    targetId: string,
    actions: readonly AdminAuditAction[] | null,
    limit: number,
    before?: Date,
  ): Promise<AdminAuditEntry[]>;
}

export interface OtpChallengeStore {
  create(challenge: NewOtpChallenge): Promise<void>;
  find(id: string): Promise<OtpChallenge | null>;
  /** Atomically counts one attempt. False when `maxAttempts` were already used. */
  recordAttempt(id: string, maxAttempts: number): Promise<boolean>;
  /** Atomically marks the challenge used. False when it was already used, so a code works once. */
  consume(id: string, at: Date): Promise<boolean>;
  /** Atomically swaps in a new code, unless it was last sent after `sentBefore` or `maxSends` is reached. */
  replaceCode(id: string, code: OtpCodeReplacement, sentBefore: Date, maxSends: number): Promise<boolean>;
  delete(id: string): Promise<void>;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by AdminAuthenticateMiddleware, read fresh from the database on every request. */
      admin?: AdminRecord;
    }
  }
}
