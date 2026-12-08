import { StayDates } from "./stay-dates.js";
import type { ISODate, Paise } from "../types/engine.types.js";
import type { OwnEngineSettings, SettingsActor } from "../types/engine-settings.types.js";

/**
 * The hotel's booking-engine settings as nexon keeps them: one `BookingEngineData` document per
 * property ({ ndid, hId, Details }), sometimes with per-property overrides in `hotels[hid]`.
 * Gateway keys stay on the server: they are read here and never sent to a browser.
 */
export interface EngineDetails {
  HotelName?: string;
  BgImage?: string;
  Colors?: { ButtonColor?: string; BoardColor?: string; BackgroundColor?: string };
  Footer?: {
    Address?: string;
    Phone?: string;
    WhatsApp?: string;
    City?: string;
    Email?: string;
    AboutText?: string;
    Logo?: string;
  };
  Location?: string;
  CancellationPolicy?: string;
  PrivacyPolicy?: string;
  TermsConditions?: string;
  /** social pages: Facebook + FacebookRequired (shown when true), Instagram, … */
  Links?: Record<string, unknown>;
  isOnlinePayment?: boolean;
  isPayatHotel?: boolean;
  isSemiPayment?: boolean;
  addTax?: boolean;
  Gateway?: { Type?: string; API_KEY?: string; SECRET_KEY?: string };
}

export interface HotelProfile {
  hotelName?: string;
  hotelEmail?: string;
  hotelPhone?: string;
  currency?: string;
  domain?: string;
  hoteladdress?: { city?: string; State?: string; country?: string };
  hotels?: Record<string, { local?: string; city?: string; state?: string; country?: string }>;
}

export interface HotelSetup {
  ndid: string;
  hid: string;
  details: EngineDetails;
  profile: HotelProfile | null;
  /** the new engine's own settings (booking_engine_settings), over the defaults */
  engine: OwnEngineSettings;
  engineUpdatedAt?: Date | null;
  engineUpdatedBy?: SettingsActor | null;
  /** the website's (CMS) logo, before the engine's own logo is applied */
  websiteLogo?: string | null;
}

/** A nexon `Rooms` document: numbers are often stored as text. */
export interface NexonRoom {
  _id: unknown;
  roomType?: unknown;
  roomName?: unknown;
  noOfRooms?: unknown;
  adult?: unknown;
  child?: unknown;
  price?: unknown;
  isWeekendFormat?: unknown;
  changedPrice?: Record<string, unknown> | null;
  inventoryStatus?: Record<string, unknown> | null;
}

export interface RazorpayKeys {
  keyId: string;
  keySecret: string;
}

/** nexon's rules for one room type: the price of a night and how many rooms are left. */
export class NexonRoomRules {
  constructor(private readonly room: NexonRoom) {}

  static num(value: unknown, fallback = 0): number {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  get slot(): string {
    return String(this.room.roomType ?? "");
  }

  get units(): number {
    return Math.max(0, Math.floor(NexonRoomRules.num(this.room.noOfRooms)));
  }

  get maxAdults(): number {
    return Math.max(1, Math.floor(NexonRoomRules.num(this.room.adult, 2)));
  }

  get maxChildren(): number {
    return Math.max(0, Math.floor(NexonRoomRules.num(this.room.child, 0)));
  }

  /**
   * One night's room price in paise, exactly like nexon's calculate_booking_total: with weekend
   * format, Sat/Sun use changedPrice.weekend and other nights changedPrice.weekday (each falling
   * back to the base price); otherwise the date's own changedPrice, else the base price.
   */
  nightPrice(night: ISODate): Paise {
    const changed = this.room.changedPrice ?? {};
    const base = NexonRoomRules.num(this.room.price);
    const pick = (v: unknown) => (v !== undefined && v !== null && v !== "" && NexonRoomRules.num(v, NaN) >= 0 ? NexonRoomRules.num(v) : base);
    const rupees = this.room.isWeekendFormat === true || this.room.isWeekendFormat === "true"
      ? pick(StayDates.isWeekend(night) ? changed.weekend : changed.weekday)
      : pick(changed[night]);
    return Math.round(rupees * 100);
  }

  /** Rooms still free that night: inventoryStatus[date], or all rooms when the date is absent. */
  unitsOn(night: ISODate): number {
    const stored = this.room.inventoryStatus?.[night];
    const left = stored === undefined || stored === null ? this.units : Math.floor(NexonRoomRules.num(stored, this.units));
    return Math.max(0, Math.min(left, this.units));
  }

  unitsFor(checkIn: ISODate, checkOut: ISODate): number {
    const nights = StayDates.stayNights(checkIn, checkOut);
    return nights.length ? Math.min(...nights.map((n) => this.unitsOn(n))) : 0;
  }
}

/** Reads what the engine needs from a hotel's nexon settings. */
export class HotelSettings {
  constructor(private readonly setup: HotelSetup) {}

  /** The hotel's own Razorpay keys, or null when online payment isn't set up. */
  get razorpay(): RazorpayKeys | null {
    const g = this.setup.details.Gateway;
    const keyId = g?.API_KEY?.trim();
    const keySecret = g?.SECRET_KEY?.trim();
    if (!g || !/razorpay/i.test(g.Type ?? "") || !keyId || !keySecret || !/^rzp_/.test(keyId)) return null;
    return { keyId, keySecret };
  }

  /** "full" / "part" need working online payment; "hotel" needs the switch. */
  get paymentOptions(): ("full" | "part" | "hotel")[] {
    const d = this.setup.details;
    const options: ("full" | "part" | "hotel")[] = [];
    const online = this.razorpay !== null && d.isOnlinePayment !== false;
    if (online) options.push("full");
    if (online && d.isSemiPayment === true) options.push("part");
    if (d.isPayatHotel === true) options.push("hotel");
    return options;
  }

  /** Tax while addTax is on: the rate set in the engine settings (18% unless changed, as nexon). */
  get taxRate(): number {
    return this.setup.details.addTax === true ? this.setup.engine.taxRate : 0;
  }

  /** What "pay part now" takes (25% unless changed, as the old engine). */
  get partPercent(): number {
    return this.setup.engine.partPercent;
  }

  get currency(): string {
    return (this.setup.profile?.currency ?? "INR").toUpperCase();
  }
}
