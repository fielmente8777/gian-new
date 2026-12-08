import { randomUUID } from "node:crypto";

import { EngineSettingsRules, MapLink, PolicyText, PromoCodes } from "../domain/engine-settings.js";
import { HotelSettings, type HotelSetup } from "../domain/nexon-hotel.js";
import { EngineError } from "../errors/engine.errors.js";
import type { EngineSettingsStore } from "../repositories/engine-settings.repository.js";
import type { HotelStore } from "../repositories/hotel.repository.js";
import type {
  EngineSettingsPatch,
  EngineSettingsView,
  NexonEngineSettings,
  OwnEngineSettings,
  SettingsActor,
} from "../types/engine-settings.types.js";

/** Who reads the page: the hotel sees "Eazotel team" for staff changes, staff see the email. */
export type SettingsAudience = "hotel" | "staff";

export interface EngineSettingsDeps {
  hotels: Pick<HotelStore, "setup">;
  store: EngineSettingsStore;
  now: () => Date;
}

const OWN_KEYS: (keyof OwnEngineSettings)[] = [
  "bookingsOpen",
  "enquiriesOpen",
  "checkInTime",
  "checkOutTime",
  "maxNights",
  "houseRules",
  "highlights",
  "nearby",
  "taxRate",
  "partPercent",
  "logoUrl",
  "promoCodes",
  "extras",
];

/** nexon field (inside Details) for each setting the old engine also reads */
const NEXON_FIELDS: Record<keyof NexonEngineSettings, string> = {
  payFull: "isOnlinePayment",
  payPart: "isSemiPayment",
  payAtHotel: "isPayatHotel",
  addTax: "addTax",
  razorpayKeyId: "Gateway.API_KEY",
  brandColor: "Colors.ButtonColor",
  bannerUrl: "BgImage",
  mapEmbedUrl: "Location",
  cancellationPolicy: "CancellationPolicy",
  privacyPolicy: "PrivacyPolicy",
  termsAndConditions: "TermsConditions",
};

/**
 * The booking engine settings of one property: read and changed the same way from the hotel
 * dashboard and the admin console. What the old engine also reads is written to nexon's
 * BookingEngineData (so both engines agree); the rest to booking_engine_settings.
 */
export class EngineSettingsService {
  constructor(private readonly deps: EngineSettingsDeps) {}

  async view(ndid: string, hid: string, audience: SettingsAudience): Promise<EngineSettingsView> {
    return EngineSettingsService.toView(await this.setup(ndid, hid), audience);
  }

  /** Saves the fields sent. Answers the new settings and the names of the fields that changed. */
  async update(
    ndid: string,
    hid: string,
    patch: EngineSettingsPatch,
    actor: SettingsActor,
    audience: SettingsAudience,
  ): Promise<{ settings: EngineSettingsView; changed: string[] }> {
    const setup = await this.setup(ndid, hid);
    const before = EngineSettingsService.toView(setup, audience);
    const clean = EngineSettingsService.clean(patch, before);

    const own: Partial<OwnEngineSettings> = {};
    for (const key of OWN_KEYS) if (clean[key] !== undefined) (own as Record<string, unknown>)[key] = clean[key];
    const nexon: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(NEXON_FIELDS) as [keyof NexonEngineSettings, string][]) {
      const value = clean[key];
      if (value === undefined) continue;
      nexon[field] = EngineSettingsService.toNexon(key, value);
    }
    if (clean.razorpayKeyId !== undefined || clean.razorpayKeySecret) nexon["Gateway.Type"] = "Razorpay";
    if (clean.razorpayKeySecret) nexon["Gateway.SECRET_KEY"] = clean.razorpayKeySecret;

    const changed = EngineSettingsRules.changedFields(before as unknown as Record<string, unknown>, { ...own, ...EngineSettingsService.nexonOnly(clean) });
    if (clean.razorpayKeySecret) changed.push("razorpayKeySecret");
    if (changed.length > 0) {
      const at = this.deps.now();
      if (!(await this.deps.store.saveNexon(ndid, hid, nexon))) throw EngineError.propertyNotFound();
      if (Object.keys(own).length > 0) await this.deps.store.saveOwn(ndid, hid, own, actor, at);
      else await this.deps.store.touch(ndid, hid, actor, at);
    }
    return { settings: changed.length ? await this.view(ndid, hid, audience) : before, changed };
  }

  private async setup(ndid: string, hid: string): Promise<HotelSetup> {
    const setup = await this.deps.hotels.setup(ndid, hid);
    if (!setup) throw EngineError.propertyNotFound();
    return setup;
  }

  static toView(setup: HotelSetup, audience: SettingsAudience): EngineSettingsView {
    const d = setup.details;
    const g = d.Gateway ?? {};
    const by = setup.engineUpdatedBy;
    const local = setup.profile?.hotels?.[setup.hid];
    return {
      ndid: setup.ndid,
      hid: setup.hid,
      name: (d.HotelName || local?.local || setup.profile?.hotelName || "Hotel").trim(),
      ...setup.engine,
      payFull: d.isOnlinePayment !== false && !!g.API_KEY,
      payPart: d.isSemiPayment === true,
      payAtHotel: d.isPayatHotel === true,
      addTax: d.addTax === true,
      razorpayKeyId: (g.API_KEY ?? "").trim(),
      hasRazorpaySecret: !!g.SECRET_KEY?.trim(),
      razorpayReady: new HotelSettings(setup).razorpay !== null,
      brandColor: d.Colors?.ButtonColor && /^#[0-9a-f]{6}$/i.test(d.Colors.ButtonColor) ? d.Colors.ButtonColor : null,
      bannerUrl: d.BgImage && /^https:\/\//.test(d.BgImage) ? d.BgImage : null,
      mapEmbedUrl: MapLink.isShowable(d.Location?.trim()) ? d.Location!.trim() : null,
      cancellationPolicy: PolicyText.toText(d.CancellationPolicy),
      privacyPolicy: PolicyText.toText(d.PrivacyPolicy),
      termsAndConditions: PolicyText.toText(d.TermsConditions),
      websiteLogoUrl: setup.websiteLogo ?? null,
      updatedAt: setup.engineUpdatedAt ? setup.engineUpdatedAt.toISOString() : null,
      updatedBy: by ? (by.kind === "staff" && audience === "hotel" ? "Eazotel team" : by.email ?? by.id) : null,
    };
  }

  /** Checks what the shapes can't (map links, unique codes, date order) and fills ids. */
  static clean(patch: EngineSettingsPatch, before: EngineSettingsView): EngineSettingsPatch {
    const out: EngineSettingsPatch = { ...patch };
    if (patch.mapEmbedUrl !== undefined) {
      const map = MapLink.normalise(patch.mapEmbedUrl ?? "");
      if ("error" in map) throw EngineError.invalidSettings(map.error);
      out.mapEmbedUrl = map.url;
    }
    if (patch.razorpayKeyId !== undefined) {
      const key = patch.razorpayKeyId.trim();
      if (key && !/^rzp_(live|test)_[A-Za-z0-9]+$/.test(key)) throw EngineError.invalidSettings("A Razorpay Key ID starts with rzp_live_ or rzp_test_.");
      out.razorpayKeyId = key;
    }
    if (patch.razorpayKeySecret !== undefined) {
      const secret = patch.razorpayKeySecret.trim();
      if (secret && !/^[A-Za-z0-9]{16,64}$/.test(secret)) throw EngineError.invalidSettings("That doesn't look like a Razorpay Key Secret.");
      out.razorpayKeySecret = secret || undefined;
    }
    const onlineWanted = patch.payFull ?? before.payFull;
    const keyAfter = out.razorpayKeyId ?? before.razorpayKeyId;
    if (patch.payFull === true && !keyAfter) throw EngineError.invalidSettings("Add your Razorpay keys before turning on online payment.");
    if (patch.payPart === true && !onlineWanted) throw EngineError.invalidSettings("Paying part online needs online payment on.");
    if (patch.checkInTime !== undefined && patch.checkOutTime !== undefined && patch.checkInTime === patch.checkOutTime) {
      throw EngineError.invalidSettings("Check-in and check-out can't be at the same time.");
    }
    if (patch.houseRules) out.houseRules = EngineSettingsService.lines(patch.houseRules);
    if (patch.highlights) out.highlights = EngineSettingsService.lines(patch.highlights);
    if (patch.nearby) out.nearby = patch.nearby.map((n) => ({ name: n.name.trim(), time: (n.time ?? "").trim() })).filter((n) => n.name);
    if (patch.promoCodes) {
      const seen = new Set<string>();
      out.promoCodes = patch.promoCodes.map((p) => {
        const code = PromoCodes.normalise(p.code);
        if (!/^[A-Z0-9_-]{3,20}$/.test(code)) throw EngineError.invalidSettings(`Promo code "${p.code}": use 3 to 20 letters or numbers.`);
        if (seen.has(code)) throw EngineError.invalidSettings(`Promo code ${code} is listed twice.`);
        seen.add(code);
        if (p.validFrom && p.validTo && p.validTo < p.validFrom) throw EngineError.invalidSettings(`Promo code ${code}: the end date is before the start date.`);
        return { ...p, id: p.id || randomUUID(), code, description: p.description.trim(), validFrom: p.validFrom || null, validTo: p.validTo || null };
      });
    }
    if (patch.extras) {
      out.extras = patch.extras.map((e) => ({ ...e, id: e.id || randomUUID(), name: e.name.trim(), description: e.description.trim() }));
    }
    for (const key of ["cancellationPolicy", "privacyPolicy", "termsAndConditions"] as const) {
      if (patch[key] !== undefined) out[key] = patch[key]!.trim();
    }
    return out;
  }

  private static lines(list: string[]): string[] {
    return [...new Set(list.map((l) => l.trim()).filter(Boolean))];
  }

  private static nexonOnly(patch: EngineSettingsPatch): Partial<NexonEngineSettings> {
    return Object.fromEntries(Object.keys(NEXON_FIELDS).filter((k) => (patch as Record<string, unknown>)[k] !== undefined).map((k) => [k, (patch as Record<string, unknown>)[k]]));
  }

  private static toNexon(key: keyof NexonEngineSettings, value: unknown): unknown {
    if (key === "cancellationPolicy" || key === "privacyPolicy" || key === "termsAndConditions") return PolicyText.toHtml(String(value ?? ""));
    if (key === "mapEmbedUrl" || key === "brandColor" || key === "bannerUrl") return value ?? "";
    return value;
  }
}
