// Writes the plans page's catalogue (docs: "Plans page – per-user pricing", 2026-12-14) into the
// database: plan prices, what each plan includes, users and AI credits per user, app names, prices
// and descriptions, and the settings (user prices, cycles, GST). Shows what would change and
// writes nothing unless --apply. After this, staff change everything from the admin console
// (Billing → Plans & pricing).
//
//   npx tsx scripts/seed-billing.ts            # dry run: prints the changes
//   npx tsx scripts/seed-billing.ts --apply    # writes them
//
// Point MONGO_URI at a copy of the database first if you only want to try it.
import { parseArgs } from "node:util";

import { EnvValidationError, loadConfig } from "../src/config/index.js";
import { CatalogueRepository } from "../src/modules/billing/repositories/catalogue.repository.js";
import type { AppInput, BillingSettings, PlanInput } from "../src/modules/billing/index.js";
import { Database } from "../src/shared/database/database.js";
import { LoggerFactory } from "../src/shared/logger/logger.js";

const { values } = parseArgs({ options: { apply: { type: "boolean", default: false } } });

const EVERY_APP = [
  "booking_engine",
  "lead_management",
  "whatsapp",
  "exotel",
  "eazbot",
  "meta",
  "googleadsinsights",
  "social_media",
  "grm",
  "webhook",
];

/** What each existing plan becomes, by planName. */
const PLANS: Record<string, Omit<PlanInput, "code">> = {
  BASIC: {
    name: "Basic",
    tagline: "For small hotels starting with direct bookings.",
    price: 499,
    includedApps: [],
    highlights: ["1 property", "1 full user included", "100 AI credits / user / month", "Email support"],
    limits: { teamMembers: 1, properties: 1, aiCreditsPerUser: 100, aiCreditsMonthly: 100, maxLeadsPerMonth: -1 },
    support: "standard",
    isPublic: true,
    isCustom: false,
    customPriceLabel: "",
    customPriceNote: "",
    customCtaLabel: "",
    visibleTo: [],
    isActive: true,
    featured: false,
    sortOrder: 10,
    extraUserPrice: null,
    frontDeskUserPrice: null,
  },
  PRO: {
    name: "Pro",
    tagline: "For growing hotels that want bookings and leads in one place.",
    price: 999,
    includedApps: ["booking_engine", "lead_management"],
    highlights: [
      "1 property",
      "3 full users included",
      "Booking Engine + Lead Management included",
      "500 AI credits / user / month",
      "Priority support",
    ],
    limits: { teamMembers: 3, properties: 1, aiCreditsPerUser: 500, aiCreditsMonthly: 1500, maxLeadsPerMonth: -1 },
    support: "premium",
    isPublic: true,
    isCustom: false,
    customPriceLabel: "",
    customPriceNote: "",
    customCtaLabel: "",
    visibleTo: [],
    isActive: true,
    featured: true,
    sortOrder: 20,
    extraUserPrice: null,
    frontDeskUserPrice: null,
  },
  ENTERPRISE: {
    name: "Enterprise",
    tagline: "For hotel groups needing custom integrations.",
    price: 0,
    includedApps: EVERY_APP,
    highlights: ["Unlimited properties", "Volume user pricing", "All apps included", "Dedicated account manager"],
    limits: { teamMembers: -1, properties: -1, aiCreditsPerUser: -1, aiCreditsMonthly: -1, maxLeadsPerMonth: -1 },
    support: "enterprise",
    isPublic: true,
    isCustom: true,
    customPriceLabel: "Let's talk",
    customPriceNote: "Quote built around your properties",
    customCtaLabel: "Talk to sales",
    visibleTo: [],
    isActive: true,
    featured: false,
    sortOrder: 30,
    // front-desk users are included on Enterprise; extra full users are quoted
    extraUserPrice: null,
    frontDeskUserPrice: 0,
  },
};

/** Every app as the plans page sells it, by code. Rupees per month per property, before GST. */
const APPS: Record<string, Omit<AppInput, "code">> = {
  booking_engine: {
    name: "Booking Engine + Reservation Desk",
    description: "Take commission-free direct bookings on your website.",
    price: 1000,
    grants: [],
    isActive: true,
    sortOrder: 1,
  },
  lead_management: {
    name: "Lead Management",
    description: "Every enquiry from web, ads and calls in one pipeline.",
    price: 500,
    grants: [],
    isActive: true,
    sortOrder: 2,
  },
  whatsapp: {
    name: "WhatsApp Chat",
    description: "Reply to guests on WhatsApp from the dashboard.",
    price: 1000,
    grants: [],
    isActive: true,
    sortOrder: 3,
  },
  exotel: {
    name: "Exotel Call Tracking",
    description: "Track and record calls from ads and your website.",
    price: 1000,
    grants: [],
    isActive: true,
    sortOrder: 4,
  },
  eazbot: { name: "Eazbot", description: "AI chat assistant that answers guests 24/7.", price: 500, grants: [], isActive: true, sortOrder: 5 },
  meta: {
    name: "Meta Leads",
    description: "Pull Facebook and Instagram lead forms in automatically.",
    price: 500,
    grants: [],
    isActive: true,
    sortOrder: 6,
  },
  googleadsinsights: {
    name: "Google Ads Insights",
    description: "See spend, leads and cost per booking in one view.",
    price: 500,
    grants: [],
    isActive: true,
    sortOrder: 7,
  },
  social_media: {
    name: "Social Media",
    description: "Plan and publish posts across your channels.",
    price: 500,
    grants: [],
    isActive: true,
    sortOrder: 8,
  },
  grm: {
    name: "GRM",
    // the PDF left this line open ("[One-line description of GRM]"): proposed wording
    description: "Guests send requests by QR code; your team tracks each one until it's done.",
    price: 500,
    grants: [],
    isActive: true,
    sortOrder: 9,
  },
  // sold as one app; the dashboard knows it as two keys
  webhook: {
    name: "Integrations",
    description: "Webhooks and WordPress webhook, together.",
    price: 500,
    grants: ["wordpress_webhook"],
    isActive: true,
    sortOrder: 10,
  },
  // no longer sold alone (Integrations turns it on); hotels that had it keep it through Integrations
  wordpress_webhook: {
    name: "WordPress Webhook",
    description: "Included in Integrations.",
    price: 500,
    grants: [],
    isActive: false,
    sortOrder: 11,
  },
};

const SETTINGS: Omit<BillingSettings, "updatedAt" | "updatedBy" | "invoice"> = {
  currency: "INR",
  gstPercent: 18,
  seatPrice: 499,
  frontDeskSeatPrice: 149,
  trialDays: 14,
  cycles: [
    { months: 1, label: "Monthly", discountPercent: 0, isActive: true },
    { months: 3, label: "Quarterly", discountPercent: 10, isActive: true },
    { months: 6, label: "Half-yearly", discountPercent: 15, isActive: true },
    { months: 12, label: "Yearly", discountPercent: 30, isActive: true },
  ],
};

const show = (value: unknown) => JSON.stringify(value);

try {
  const config = loadConfig();
  const database = new Database(config.database, LoggerFactory.create(config.app));
  await database.connect();
  const catalogue = new CatalogueRepository();
  const by = "scripts/seed-billing.ts";
  const now = new Date();
  console.log(`Database "${config.database.MONGO_DB}" · ${values.apply ? "APPLYING" : "dry run (add --apply to write)"}\n`);

  const apps = await catalogue.apps();
  const known = new Set(apps.map((a) => a.code));
  for (const plan of await catalogue.plans()) {
    const target = PLANS[plan.code];
    if (!target) {
      console.log(`plan ${plan.code}: left as it is`);
      continue;
    }
    const included = target.includedApps.filter((c) => known.has(c));
    const missing = target.includedApps.filter((c) => !known.has(c));
    const changes = { ...target, includedApps: included };
    const diff = Object.entries(changes).filter(([k, v]) => show(v) !== show(plan[k as keyof typeof plan]));
    console.log(`plan ${plan.code}: ${diff.length ? "" : "no changes"}`);
    for (const [k, v] of diff) console.log(`  ${k}: ${show(plan[k as keyof typeof plan])}  →  ${show(v)}`);
    if (missing.length) console.log(`  (skipped unknown app codes: ${missing.join(", ")})`);
    if (values.apply && diff.length) await catalogue.updatePlan(plan.id, changes, by, now);
  }

  console.log("");
  for (const app of apps) {
    const target = APPS[app.code];
    if (!target) {
      console.log(`app ${app.code}: left as it is (not on the plans page)`);
      continue;
    }
    const diff = Object.entries(target).filter(([k, v]) => show(v) !== show(app[k as keyof typeof app]));
    console.log(`app ${app.code}: ${diff.length ? "" : "no changes"}`);
    for (const [k, v] of diff) console.log(`  ${k}: ${show(app[k as keyof typeof app])}  →  ${show(v)}`);
    if (values.apply && diff.length) await catalogue.updateApp(app.id, target, now);
  }
  for (const code of Object.keys(APPS).filter((c) => !known.has(c))) console.log(`app ${code}: not in the database, skipped`);

  const current = await catalogue.settings();
  const pick = (x: typeof SETTINGS) => ({ gst: x.gstPercent, user: x.seatPrice, frontDesk: x.frontDeskSeatPrice, cycles: x.cycles });
  console.log(`\nsettings: ${show(pick(current))}`);
  console.log(`      →   ${show(pick(SETTINGS))}`);
  // invoice details are entered by staff in the admin console and kept as they are
  if (values.apply) await catalogue.saveSettings({ ...SETTINGS, invoice: current.invoice }, by, now);

  console.log(values.apply ? "\nDone." : "\nNothing written. Run again with --apply to save.");
  await database.disconnect();
} catch (error) {
  console.error(error instanceof EnvValidationError ? error.message : error);
  process.exit(1);
}
