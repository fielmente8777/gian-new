import type { ISODate } from "./engine.types.js";

/** How an add-on is charged. Same words as the engine's Extra.pricing. */
export type ExtraPricing = "per_stay" | "per_night" | "per_adult_per_night";

/** An add-on the guest can choose (airport pickup, breakfast…). Price in rupees. */
export interface ExtraSetting {
  id: string;
  name: string;
  description: string;
  pricing: ExtraPricing;
  price: number;
  /** ask the guest for a flight number (pickups) */
  needsFlightNumber: boolean;
  active: boolean;
}

/** A promo code: a percent off the room price, before tax. */
export interface PromoCodeSetting {
  id: string;
  code: string;
  percent: number;
  /** what the guest reads, e.g. "10% off stays of 3 nights or more" */
  description: string;
  /** shown on the property page as an offer the guest can copy */
  public: boolean;
  active: boolean;
  /** check-in must fall in these days (inclusive); null = no limit */
  validFrom: ISODate | null;
  validTo: ISODate | null;
  minNights: number;
}

export interface NearbyPlace {
  name: string;
  time: string;
}

/** What the new engine keeps on its own: `booking_engine_settings`, one document per property. */
export interface OwnEngineSettings {
  bookingsOpen: boolean;
  enquiriesOpen: boolean;
  checkInTime: string;
  checkOutTime: string;
  maxNights: number;
  houseRules: string[];
  highlights: string[];
  nearby: NearbyPlace[];
  /** GST percent while tax is on */
  taxRate: number;
  /** what "pay part now" takes, percent */
  partPercent: number;
  /** the engine's own logo; null = the website logo */
  logoUrl: string | null;
  promoCodes: PromoCodeSetting[];
  extras: ExtraSetting[];
}

/** What nexon's BookingEngineData already holds, so the old engine sees the same. */
export interface NexonEngineSettings {
  payFull: boolean;
  payPart: boolean;
  payAtHotel: boolean;
  addTax: boolean;
  razorpayKeyId: string;
  brandColor: string | null;
  bannerUrl: string | null;
  mapEmbedUrl: string | null;
  cancellationPolicy: string;
  privacyPolicy: string;
  termsAndConditions: string;
}

/** The settings page: everything above, plus what is only shown. The Razorpay secret never leaves the server. */
export interface EngineSettingsView extends OwnEngineSettings, NexonEngineSettings {
  ndid: string;
  hid: string;
  name: string;
  hasRazorpaySecret: boolean;
  /** online payment works: keys saved and they look like Razorpay keys */
  razorpayReady: boolean;
  /** the logo of the hotel's website (CMS), used when logoUrl is null */
  websiteLogoUrl: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

/** A change: only the fields sent. The secret is write-only. */
export type EngineSettingsPatch = Partial<OwnEngineSettings & NexonEngineSettings> & { razorpayKeySecret?: string };

/** Who changed it: a hotel user or Eazotel staff (shown as "Eazotel team" to the hotel). */
export interface SettingsActor {
  kind: "hotel" | "staff";
  id: string;
  email: string | null;
}
