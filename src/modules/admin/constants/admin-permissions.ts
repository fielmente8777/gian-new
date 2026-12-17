/**
 * What staff can do. Base permissions come with every admin account. Advanced permissions are
 * given to an admin one by one by a super admin. Super-only permissions can never be given:
 * the only way to get them is the super_admin role. A super admin always has all of them.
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
