import { randomBytes, randomInt } from "node:crypto";

import { BOOKING_ENGINE_DATA_TEMPLATE } from "../templates/booking-engine-data.template.js";
import { OTA_DETAILS_TEMPLATE } from "../templates/ota-details.template.js";
import { WEBSITE_DATA_TEMPLATE } from "../templates/website-data.template.js";
import type { AccountsConfig } from "../config/accounts.config.js";
import type { AccountStore, ProvisioningPlan, ProvisioningStepName } from "../types/accounts.types.js";
import { TemplateFiller } from "./template-filler.js";

export interface StepContext {
  plan: ProvisioningPlan;
  store: AccountStore;
  config: AccountsConfig;
  now: Date;
}

/** One part of setting up an account. `run` is skipped when `isDone` (a retry finishes the rest). */
export interface ProvisioningStep {
  readonly name: ProvisioningStepName;
  isDone(ctx: StepContext): Promise<boolean>;
  run(ctx: StepContext): Promise<void>;
}

/** nexon's date format on the profile: "26-12-16" */
const yymmdd = (date: Date) => date.toISOString().slice(2, 10);

/** The values nexon put into its templates, from the form. */
export function templateValues({ plan, config }: StepContext): TemplateFiller {
  const { input, ndid, hid, domain } = plan;
  return new TemplateFiller({
    ndid,
    hid,
    domain,
    hotelName: input.hotelName,
    hotelNameNoSpaces: input.hotelName.replace(/ /g, ""),
    // nexon puts the hotel name in hotelAddress: it becomes the location's name in the dashboards
    hotelAddress: input.hotelName,
    hotelEmail: input.hotelEmail,
    hotelPhone: input.hotelPhone,
    hotelCity: input.city,
    hotelState: input.state,
    hotelCountry: input.country,
    hotelPinCode: input.pinCode ?? "112233",
    logo: input.logo ?? "https://png.pngtree.com/png-vector/20190927/ourmid/pngtree-media-logo-png-image_1744656.jpg",
    backgroundColor: "#153B5B",
    buttonColor: "#0A3A75",
    fontColor: "#0A3A75",
    boardColor: "#0A3A75",
    engineLink: engineLink(config, ndid, hid),
    mapsEmbedUrl: mapsEmbedUrl(config, [input.hotelName, input.hotelName, input.state, input.city, input.country]),
  });
}

/** The Google map on a website's contact page, searched by these words. */
export const mapsEmbedUrl = (config: AccountsConfig, place: (string | null)[]) =>
  `https://www.google.com/maps/embed/v1/place?key=${config.ACCOUNTS_GOOGLE_MAPS_EMBED_KEY}&q=${place.map((part) => encodeURIComponent(part ?? "")).join("+")}`;

export const engineLink = (config: AccountsConfig, ndid: string, hid: string) =>
  `${config.ACCOUNTS_ENGINE_URL.replace(/\/+$/, "")}?id=${ndid}&hid=${hid}`;

export const websiteLink = (config: AccountsConfig, domain: string) => `https://${domain}.${config.ACCOUNTS_WEBSITE_DOMAIN}`;

/** Zucks_profile in nexon's create_profile shape (plan P1, template 1). A blank profile is filled instead. */
export class ProfileStep implements ProvisioningStep {
  readonly name = "profile";

  async isDone({ plan, store }: StepContext): Promise<boolean> {
    return Boolean((await store.profile(plan.ndid))?.hotelName);
  }

  async run({ plan, store, now }: StepContext): Promise<void> {
    const { ndid, hid, domain, input } = plan;
    const location = { local: input.hotelName, city: input.city, state: input.state, country: input.country, pinCode: input.pinCode };
    const existing = await store.profile(ndid);
    if (existing) {
      // left blank by an older sign-up: fill it, keep its location id
      await store.fillBlankProfile(ndid, {
        domain: existing.domain || domain,
        hotelName: input.hotelName,
        hotelEmail: input.hotelEmail,
        hotelPhone: input.hotelPhone,
        currency: input.currency,
        [`hotels.${hid}`]: location,
      });
      return;
    }
    await store.insertProfile({
      ndid,
      domain,
      template: "1",
      plan: { name: "P1", activationDate: yymmdd(now), expiryDate: yymmdd(new Date(now.getTime() + 15 * 86_400_000)) },
      onBoardinDate: now,
      hotelName: input.hotelName,
      hotelDescription: input.description || "Best Hotel",
      hotelEmail: input.hotelEmail,
      hotelPhone: input.hotelPhone,
      currency: input.currency,
      isVerified: false,
      dinabiteToken: { access_token: "None" },
      watiCreds: { tenantId: "None", watiAccessToken: "None" },
      hotels: { [hid]: location },
      uId: ndid,
    });
  }
}

/** WebsiteData: the hotel website (template 1), as nexon builds it. */
export class WebsiteStep implements ProvisioningStep {
  readonly name = "website";
  isDone = ({ plan, store }: StepContext) => store.hasWebsite(plan.ndid);
  run = (ctx: StepContext) => ctx.store.insertWebsite(templateValues(ctx).fill(structuredClone(WEBSITE_DATA_TEMPLATE)));
}

/** BookingEngineData for the first property, as nexon builds it (no gateway keys yet). */
export class EngineStep implements ProvisioningStep {
  readonly name = "engine";
  isDone = ({ plan, store }: StepContext) => store.hasEngine(plan.ndid, plan.hid);
  run = (ctx: StepContext) => ctx.store.insertEngine(templateValues(ctx).fill(structuredClone(BOOKING_ENGINE_DATA_TEMPLATE)));
}

/** OTADetails, as nexon writes it for the onboarding form. */
export class OtaStep implements ProvisioningStep {
  readonly name = "ota";
  isDone = ({ plan, store }: StepContext) => store.hasOta(plan.ndid, plan.hid);
  run = (ctx: StepContext) => ctx.store.insertOta(templateValues(ctx).fill(structuredClone(OTA_DETAILS_TEMPLATE)));
}

/** Zucks_hotellinks: the website and engine links (plan P1 has both). */
export class LinksStep implements ProvisioningStep {
  readonly name = "links";
  isDone = ({ plan, store }: StepContext) => store.hasLinks(plan.ndid);
  run = ({ plan, store, config }: StepContext) =>
    store.insertLinks({
      ndid: plan.ndid,
      websiteLink: websiteLink(config, plan.domain),
      bookingEngineLink: engineLink(config, plan.ndid, plan.hid),
      dashboardLink: "None",
    });
}

/** Zucks_otp_storage: nexon keeps one random code per account. */
export class OtpStep implements ProvisioningStep {
  readonly name = "otp";
  isDone = ({ plan, store }: StepContext) => store.hasOtpRecord(plan.ndid);
  run = ({ plan, store }: StepContext) => store.insertOtpRecord(plan.ndid, OtpStep.code());

  /** 6 letters and digits, like nexon's generate_random_string */
  static code(): string {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    return Array.from(randomBytes(6), (byte) => chars[byte % chars.length]).join("");
  }
}

/** The free trial, exactly as gian's onboarding creates it, linked from the profile. */
export class TrialStep implements ProvisioningStep {
  readonly name = "trial";

  /** gian's onboarding turns every one of these on for the trial */
  static readonly APP_ACCESS = [
    "exotel", "grm", "eazbot", "whatsapp", "wordpress_webhook", "meta", "booking_engine", "lead_management",
    "social_media", "cms", "googleadsinsights", "frontDesk", "seoManager", "gatewayManager",
    "analyticsandreporting", "eazmail", "smsmarketing", "usermanagement", "google_analytics",
  ];

  async isDone({ plan, store }: StepContext): Promise<boolean> {
    const id = await store.subscriptionId(plan.ndid);
    // the trial exists (gian may have made it): make sure the profile points at it
    if (id) await store.setProfile(plan.ndid, { subscriptionId: id });
    return Boolean(id);
  }

  async run({ plan, store, config, now }: StepContext): Promise<void> {
    const end = new Date(now.getTime() + config.ACCOUNTS_TRIAL_DAYS * 86_400_000);
    const apps = await store.activeAppIds();
    const id = await store.insertSubscription({
      ndid: plan.ndid,
      planId: config.ACCOUNTS_TRIAL_PLAN_ID,
      apps: apps.map((appId) => ({ appId, isTrial: true, startDate: now, endDate: end })),
      startDate: now,
      endDate: end,
      status: "ACTIVE",
      currency: "INR",
      autoRenew: false,
      currentOrderId: null,
      lastPaymentId: null,
      cancelledAt: null,
      appAccess: Object.fromEntries(TrialStep.APP_ACCESS.map((key) => [key, true])),
      createdAt: now,
      updatedAt: now,
    });
    await store.setProfile(plan.ndid, { subscriptionId: id });
  }
}

/** Owner flags: onboarding done, their phone (when empty) and WhatsApp lead alerts, as gian does. */
export class OwnerStep implements ProvisioningStep {
  readonly name = "owner";
  isDone = async () => false;

  async run({ plan, store, now }: StepContext): Promise<void> {
    await store.markOnboarded(plan.ndid);
    const phone = OwnerStep.international(plan.input.hotelPhone);
    if (phone && (await store.fillOwnerPhone(plan.ndid, plan.ownerEmail, phone))) {
      await store.seedAlerts(plan.ndid, plan.hid, phone);
    }
    await store.recordOnboarding({ ndid: plan.ndid, propertyDetails: plan.input, source: "gian-new", createdAt: now });
  }

  /** "+91 98765-43210" -> "+919876543210"; null without enough digits */
  static international(phone: string): string | null {
    const digits = phone.replace(/[^\d]/g, "");
    if (digits.length < 8) return null;
    return `+${digits}`;
  }
}

/** A new 8-digit location id that no account uses (nexon's createHotelId, checked). */
export async function newHid(store: AccountStore): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const hid = String(randomInt(10_000_000, 100_000_000));
    if (!(await store.hidInUse(hid))) return hid;
  }
  throw new Error("Could not pick a free location id");
}

/** nexon's randomDomainName, limited to letters and digits: "Hotel Radiance" -> "hotelradiance". */
export async function newDomain(store: AccountStore, hotelName: string): Promise<string> {
  const base = hotelName.toLowerCase().replace(/[^a-z0-9]/g, "") || "hotel";
  if (!(await store.domainInUse(base))) return base;
  for (let attempt = 0; attempt < 20; attempt++) {
    const domain = `${base}${randomInt(10_000_000, 100_000_000)}`;
    if (!(await store.domainInUse(domain))) return domain;
  }
  throw new Error("Could not pick a free website name");
}
