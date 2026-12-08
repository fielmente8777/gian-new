import { HotelSettings, NexonRoomRules, type EngineDetails, type HotelSetup } from "../domain/nexon-hotel.js";
import { MapLink } from "../domain/engine-settings.js";
import { StayDates } from "../domain/stay-dates.js";
import { EngineError } from "../errors/engine.errors.js";
import type { HotelStore } from "../repositories/hotel.repository.js";
import type { CancellationTerms, ISODate, Property, PropertyLocation, RatePlan, RoomType, SocialKind } from "../types/engine.types.js";

/** How a room type looks on the dashboard (rooms module): names, photos, amenities. */
export interface RoomDisplay {
  slot: string;
  name: string;
  subheading: string;
  description: string;
  adults: number;
  children: number;
  photos: string[];
  amenities: string[];
  tag: string;
}

export interface CatalogRoom {
  rules: NexonRoomRules;
  type: RoomType;
}

/** One hotel, ready for the engine: its public Property and its sellable room types. */
export interface HotelContext {
  setup: HotelSetup;
  settings: HotelSettings;
  property: Property;
  rooms: CatalogRoom[];
}

export interface CatalogDeps {
  hotels: HotelStore;
  roomDisplays: (ndid: string, hid: string) => Promise<RoomDisplay[]>;
  /** S3 links → CloudFront (media.eazotel.com) */
  publicUrl: (link: string) => string;
  now: () => Date;
  /** who the Eazotel-wide search may offer (test accounts left out); everyone when absent */
  listed?: () => Promise<(ndid: string, hid: string) => boolean>;
}

export const TIMEZONE = "Asia/Kolkata";
const MAX_ROOMS = 5;

/**
 * Builds what the engine shows from the hotel's nexon settings (BookingEngineData, Zucks_profile,
 * Rooms). The hotel changes nothing to go live: the same settings the old engine used.
 */
export class HotelCatalogService {
  constructor(private readonly deps: CatalogDeps) {}

  async load(ndid: string, hid: string): Promise<HotelContext> {
    if (!ndid || !hid) throw EngineError.propertyNotFound();
    const setup = await this.deps.hotels.setup(ndid, hid);
    if (!setup) throw EngineError.propertyNotFound();
    const [nexonRooms, displays, listings] = await Promise.all([
      this.deps.hotels.rooms(ndid, hid),
      this.deps.roomDisplays(ndid, hid),
      this.deps.hotels.listings(ndid),
    ]);
    const settings = new HotelSettings(setup);
    const rooms: CatalogRoom[] = nexonRooms
      .map((doc) => new NexonRoomRules(doc))
      .filter((rules) => rules.slot && rules.units > 0)
      .map((rules) => ({ rules, type: this.roomType(rules, displays.find((d) => d.slot === rules.slot)) }));
    return { setup, settings, rooms, property: this.property(setup, settings, rooms, listings.length > 1) };
  }

  async locations(ndid: string): Promise<PropertyLocation[]> {
    const listings = await this.deps.hotels.listings(ndid);
    if (!listings.length) throw EngineError.propertyNotFound();
    return listings.map((l) => ({
      hid: l.hid,
      name: l.name || "Property",
      city: l.city,
      region: "",
      ...(l.photo ? { photo: { url: this.deps.publicUrl(l.photo) } } : {}),
    }));
  }

  /** Eazotel-wide hotel search for the engine's home page. */
  async search(query: string): Promise<(PropertyLocation & { ndid: string })[]> {
    const listed = this.deps.listed ? await this.deps.listed() : () => true;
    const hits = (await this.deps.hotels.search(query, 80)).filter((h) => listed(h.ndid, h.hid)).slice(0, 24);
    return hits.map((h) => ({
      ndid: h.ndid,
      hid: h.hid,
      name: h.name,
      city: h.city,
      region: "",
      ...(h.photo ? { photo: { url: this.deps.publicUrl(h.photo) } } : {}),
    }));
  }

  today(): ISODate {
    return StayDates.today(TIMEZONE, this.deps.now());
  }

  /** The one rate a nexon room has: its nightly price for these dates. */
  ratePlan(ctx: HotelContext, room: CatalogRoom, checkIn: ISODate, checkOut: ISODate): RatePlan {
    return {
      id: "standard",
      name: "Best available rate",
      mealPlan: "EP",
      cancellation: this.cancellation(ctx),
      nightly: StayDates.stayNights(checkIn, checkOut).map((n) => room.rules.nightPrice(n)),
      // nexon prices are per room, whoever stays (up to the room's capacity)
      baseOccupancy: room.type.maxOccupancy,
      extraAdultPerNight: 0,
      childPerNight: 0,
    };
  }

  /** nexon has no cancellation tiers: bookings follow the hotel's written policy, so none are refundable online. */
  cancellation(ctx: HotelContext): CancellationTerms {
    const policy = HotelCatalogService.plainText(ctx.setup.details.CancellationPolicy ?? "");
    const first = policy.split(/(?<=[.!?])\s+/).slice(0, 2).join(" ").slice(0, 240);
    return { refundable: false, text: first || "Cancellations follow the hotel's policy. Please contact the hotel." };
  }

  private property(setup: HotelSetup, settings: HotelSettings, rooms: CatalogRoom[], hasOtherLocations: boolean): Property {
    const d = setup.details;
    const footer = d.Footer ?? {};
    const local = setup.profile?.hotels?.[setup.hid];
    const name = (d.HotelName || local?.local || setup.profile?.hotelName || "Hotel").trim();
    const city = (local?.city || setup.profile?.hoteladdress?.city || footer.City || "").trim();
    const region = (local?.state || setup.profile?.hoteladdress?.State || "").trim();
    const address = (footer.Address || "").trim();
    const options = settings.paymentOptions;
    const photos = [d.BgImage, ...rooms.flatMap((r) => r.type.photos.slice(0, 2).map((p) => p.url))]
      .filter((u): u is string => typeof u === "string" && /^https:\/\//.test(u))
      .map((u) => this.deps.publicUrl(u))
      .filter((u, i, all) => all.indexOf(u) === i)
      .slice(0, 10)
      .map((url) => ({ url }));
    const about = HotelCatalogService.capitalise(HotelCatalogService.plainText(footer.AboutText ?? ""));
    const color = d.Colors?.ButtonColor;
    const rate = settings.taxRate;
    const engine = setup.engine;
    const logo = engine.logoUrl || footer.Logo;
    const offers = engine.promoCodes.filter((p) => p.active && p.public);
    return {
      ndid: setup.ndid,
      hid: setup.hid,
      name,
      ...(logo ? { logoUrl: this.deps.publicUrl(logo) } : {}),
      city,
      region,
      address,
      ...(city ? { breadcrumb: region ? `${city} / ${region}` : city } : {}),
      photos,
      ...(about.length > 30 ? { overview: { title: `About ${name}`, body: about.slice(0, 1200) } } : {}),
      location: {
        area: city || undefined,
        mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([name, address, city].filter(Boolean).join(", "))}`,
      },
      ...(engine.highlights.length ? { highlights: engine.highlights } : {}),
      ...(engine.nearby.length ? { nearby: engine.nearby.map((n) => ({ name: n.name, ...(n.time ? { time: n.time } : {}) })) } : {}),
      policies: {
        checkInTime: engine.checkInTime,
        checkOutTime: engine.checkOutTime,
        // short house rules only; the cancellation policy travels whole in policyTexts.cancellation
        lines: engine.houseRules,
      },
      contact: {
        phone: (footer.Phone || setup.profile?.hotelPhone || "").replace(/[^\d+ ]/g, "").trim() || undefined,
        whatsapp: (footer.WhatsApp || "").replace(/[^\d+ ]/g, "").trim() || undefined,
        email: footer.Email || setup.profile?.hotelEmail || undefined,
      },
      bookingsEnabled: engine.bookingsOpen && options.length > 0 && rooms.length > 0 && settings.currency === "INR",
      enquiriesEnabled: engine.enquiriesOpen,
      hasOtherLocations,
      currency: "INR",
      timezone: TIMEZONE,
      ...(color && /^#[0-9a-f]{6}$/i.test(color) ? { brandColor: color } : {}),
      payment: {
        options,
        partPercent: settings.partPercent,
        methods: options.some((o) => o !== "hotel") ? ["UPI", "Cards", "Netbanking"] : ["Pay at hotel"],
      },
      taxSlabs: rate ? [{ upTo: null, rate }] : [],
      extrasTaxRate: rate,
      limits: {
        maxRooms: MAX_ROOMS,
        maxAdultsPerRoom: Math.max(1, ...rooms.map((r) => r.type.maxAdults)),
        maxChildrenPerRoom: Math.max(0, ...rooms.map((r) => r.type.maxOccupancy - 1)),
        maxInfantsPerRoom: 1,
        childAgeMin: 2,
        childAgeMax: 12,
        maxNights: engine.maxNights,
      },
      legal: {},
      ...(HotelCatalogService.policyTexts(d) ? { policyTexts: HotelCatalogService.policyTexts(d) } : {}),
      ...(HotelCatalogService.social(d).length ? { social: HotelCatalogService.social(d) } : {}),
      ...(HotelCatalogService.mapEmbed(d.Location) ? { mapEmbedUrl: HotelCatalogService.mapEmbed(d.Location)! } : {}),
      promoEnabled: engine.promoCodes.some((p) => p.active),
      ...(offers.length ? { offers: offers.map((p) => ({ code: p.code, text: p.description || `${p.percent}% off` })) } : {}),
    };
  }

  /** The hotel's privacy, terms and cancellation texts (HTML in nexon) as plain paragraphs. */
  static policyTexts(d: EngineDetails): Property["policyTexts"] | undefined {
    const out: NonNullable<Property["policyTexts"]> = {};
    const privacy = HotelCatalogService.paragraphs(d.PrivacyPolicy ?? "");
    const terms = HotelCatalogService.paragraphs(d.TermsConditions ?? "");
    const cancellation = HotelCatalogService.paragraphs(d.CancellationPolicy ?? "");
    // nexon's placeholders ("Privacy of engine") are not policies
    const real = (t: string) => t.length > 40;
    if (real(privacy)) out.privacy = privacy.slice(0, 20_000);
    if (real(terms)) out.terms = terms.slice(0, 20_000);
    if (real(cancellation)) out.cancellation = cancellation.slice(0, 20_000);
    return Object.keys(out).length ? out : undefined;
  }

  /** Social links the hotel switched on (FacebookRequired: true) with a real https link. */
  static social(d: EngineDetails): { kind: SocialKind; url: string }[] {
    const links = d.Links ?? {};
    const kinds: [string, SocialKind][] = [
      ["Instagram", "instagram"],
      ["Facebook", "facebook"],
      ["Youtube", "youtube"],
      ["Linkedin", "linkedin"],
      ["Twitter", "twitter"],
      ["Tripadvisors", "tripadvisor"],
    ];
    const out: { kind: SocialKind; url: string }[] = [];
    for (const [key, kind] of kinds) {
      const url = links[key];
      if (links[`${key}Required`] !== true || typeof url !== "string") continue;
      try {
        const u = new URL(url.trim());
        if (u.protocol === "https:" && !/\s/.test(url.trim())) out.push({ kind, url: u.toString() });
      } catch {
        // a typed name instead of a link: left out
      }
    }
    return out;
  }

  /** Only Google's own embed links are framed on the page. */
  static mapEmbed(location: string | undefined): string | null {
    const url = (location ?? "").trim();
    return MapLink.isShowable(url) ? url : null;
  }

  /** "located in Goa…" → "Located in Goa…" */
  static capitalise(text: string): string {
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  /** HTML to paragraphs separated by a blank line. */
  static paragraphs(html: string): string {
    return String(html)
      .replace(/<\/(p|div|h\d|ol|ul)>|<br\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>/gi, "\n• ")
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&rsquo;/g, "'")
      .split("\n")
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\n\n");
  }

  private roomType(rules: NexonRoomRules, display: RoomDisplay | undefined): RoomType {
    const maxAdults = display?.adults || rules.maxAdults;
    const maxOccupancy = maxAdults + (display?.children ?? rules.maxChildren);
    const amenities = display?.amenities ?? [];
    return {
      id: rules.slot,
      name: display?.name || "Room",
      beds: display?.subheading || "",
      maxOccupancy,
      maxAdults,
      highlights: amenities.slice(0, 3),
      amenities: amenities.length ? HotelCatalogService.chunk(amenities, 4) : [],
      ...(display?.description ? { description: display.description } : {}),
      ...(display?.tag ? { tag: display.tag } : {}),
      photos: (display?.photos ?? []).filter((u) => /^https:\/\//.test(u)).map((url) => ({ url: this.deps.publicUrl(url) })),
    };
  }

  private static chunk<T>(list: T[], size: number): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
  }

  /** Hotel texts are stored as HTML in nexon: plain text, whitespace collapsed. */
  static plainText(html: string): string {
    return String(html)
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<\/(p|li|div|h\d)>/gi, ". ")
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&rsquo;/g, "'")
      .replace(/\s+/g, " ")
      .replace(/(\.\s*){2,}/g, ". ")
      .replace(/^[.\s]+/, "")
      .trim();
  }
}
