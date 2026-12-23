/**
 * What staff can do. Base permissions come with every account. Advanced permissions are given
 * one by one (each role starts from a preset that can be edited per person). Super-only
 * permissions can never be given: only the tech and super_admin roles have them, and those two
 * always have every permission.
 */
export const ADMIN_BASE_PERMISSIONS = [
  "clients.view",
  "clients.edit",
  "subscriptions.view",
  "credits.view",
  // how the mobile app is used: counts only, no person or hotel
  "app_usage.view",
  // the Trade Directory: import and edit partners, approve client access, see and stop outreach
  // (every admin, not only super admins: owner's decision 2026-11-26)
  "trade_directory.manage",
] as const;

export const ADMIN_ADVANCED_PERMISSIONS = [
  "subscriptions.manage",
  "credits.manage",
  "credits.pricing",
  // add to or take from a client's WhatsApp balance (console, or the hotel dashboard while switched in)
  "whatsapp.wallet",
  "clients.open_account",
  // revenue and payments
  "billing.view",
  // plans, prices, add-on apps, billing cycles, GST and offers
  "billing.manage",
  // every Facebook page from the Meta sign-ins, and which client gets each page's leads
  "meta_pages.manage",
  // Google Ads: connect Eazotel's Google login, link each ad account to a client, sync, change
  // campaigns and budgets, create campaigns and connect lead form webhooks
  "google_ads.manage",
  // move clients to the trash (hidden, subscription paused, nothing deleted) and restore them
  "clients.trash",
  // add, edit and remove a client's dashboard team members (logins), and send their sign-in email
  "clients.team",
  // connect and disconnect a client's apps (Meta leads, WhatsApp, Exotel, Gmail, Google Analytics),
  // save Exotel keys and make "Sign in with Meta" links for a hotel
  "clients.integrations",
  // gian's paid "Check mailboxes" (Amazon, US$0.01 an address): on / off and daily limits
  "email_checks.manage",
  // the mobile app's pictures and icons: every phone shows a change at once
  "app_assets.manage",
] as const;

export const ADMIN_SUPER_PERMISSIONS = ["team.manage", "audit.view", "clients.delete"] as const;

export type AdminAdvancedPermission = (typeof ADMIN_ADVANCED_PERMISSIONS)[number];
export type AdminPermission =
  (typeof ADMIN_BASE_PERMISSIONS)[number] | AdminAdvancedPermission | (typeof ADMIN_SUPER_PERMISSIONS)[number];

export const ALL_ADMIN_PERMISSIONS: readonly AdminPermission[] = [
  ...ADMIN_BASE_PERMISSIONS,
  ...ADMIN_ADVANCED_PERMISSIONS,
  ...ADMIN_SUPER_PERMISSIONS,
];

/**
 * The roles, most powerful first (owner's decisions 2026-12-22):
 * - tech: the technical team. Everything a super admin has. Hidden from everyone who isn't tech;
 *   only a tech can make someone tech or change one.
 * - super_admin: everything.
 * - accounts: the accounts team: billing, Zoho Books, payment setup, subscriptions and credits.
 * - manager: runs clients across the company: every client, the client tools.
 * - account_manager: looks after their own clients (the properties assigned to them).
 * - admin: base access plus whatever is given, on their assigned properties.
 * The team always keeps at least two active tech or super admins.
 */
export const ADMIN_ROLES = ["tech", "super_admin", "accounts", "manager", "account_manager", "admin"] as const;
export type AdminRoleName = (typeof ADMIN_ROLES)[number];

export interface AdminRoleInfo {
  label: string;
  description: string;
  /** every permission, whatever is saved on the person */
  allPermissions: boolean;
  /** every client; false = only their assigned properties */
  allClients: boolean;
  /** the advanced permissions a new person in this role starts with (editable per person) */
  preset: readonly AdminAdvancedPermission[];
}

export const ADMIN_ROLE_INFO: Record<AdminRoleName, AdminRoleInfo> = {
  tech: {
    label: "Tech team",
    description: "Every permission and every client.",
    allPermissions: true,
    allClients: true,
    preset: [],
  },
  super_admin: {
    label: "Super admin",
    description: "Everything, including the team and the activity log. Can't change the tech team.",
    allPermissions: true,
    allClients: true,
    preset: [],
  },
  accounts: {
    label: "Accounts",
    description: "Money: billing, Zoho Books, payments and webhooks, subscriptions and credits. Every client.",
    allPermissions: false,
    allClients: true,
    preset: ["billing.view", "billing.manage", "subscriptions.manage", "credits.manage", "credits.pricing", "whatsapp.wallet"],
  },
  manager: {
    label: "Manager",
    description: "Runs every client: their team, apps, pages, ads and subscriptions. Sees billing.",
    allPermissions: false,
    allClients: true,
    preset: [
      "clients.open_account",
      "clients.team",
      "clients.integrations",
      "clients.trash",
      "subscriptions.manage",
      "credits.manage",
      "whatsapp.wallet",
      "billing.view",
      "meta_pages.manage",
      "google_ads.manage",
    ],
  },
  account_manager: {
    label: "Account manager",
    description: "Looks after their own clients only (the properties given to them).",
    allPermissions: false,
    allClients: false,
    preset: ["clients.open_account", "clients.team", "clients.integrations"],
  },
  admin: {
    label: "Admin",
    description: "Base access, plus what is ticked, on the properties given to them.",
    allPermissions: false,
    allClients: false,
    preset: [],
  },
};

/** What each permission lets someone do, in words (the console shows these). */
export const ADMIN_PERMISSION_TEXT: Record<AdminPermission, string> = {
  "clients.view": "See clients and their details",
  "clients.edit": "Edit client profiles",
  "subscriptions.view": "See subscriptions",
  "credits.view": "See AI credits",
  "app_usage.view": "See how the mobile app is used (counts only)",
  "trade_directory.manage": "Run the Trade Directory",
  "subscriptions.manage": "Pause, renew, expire and change a client's plan and apps",
  "credits.manage": "Give and take AI credits",
  "credits.pricing": "Set AI credit packages and prices",
  "whatsapp.wallet": "Add or take a client's WhatsApp balance",
  "clients.open_account": "Open a client's dashboard as them",
  "billing.view": "See revenue, payments, invoices and Zoho Books",
  "billing.manage": "Plans, prices, offers, GST, Zoho Books actions and where hotels pay",
  "meta_pages.manage": "Facebook pages and which client gets their leads",
  "google_ads.manage": "Google Ads accounts and campaigns",
  "clients.trash": "Move clients to the trash and restore them",
  "clients.team": "Add, edit and remove a client's dashboard logins",
  "clients.integrations": "Connect and disconnect a client's apps (Meta, WhatsApp, Exotel, Gmail, Analytics)",
  "email_checks.manage": "Paid mailbox checks: on/off and daily limits",
  "app_assets.manage": "The mobile app's pictures and icons",
  "team.manage": "Add and change staff (tech and super admin only)",
  "audit.view": "Read the activity log (tech and super admin only)",
  "clients.delete": "Delete clients for good (tech and super admin only)",
};
