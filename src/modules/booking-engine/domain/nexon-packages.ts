import type { ISODate } from "../types/engine.types.js";

type Doc = Record<string, unknown>;

/** A meal plan the hotel offers (nexon `Meal_Packages`). Prices in whole rupees. */
export interface MealPlanInput {
  name: string;
  description: string;
  price: number;
  /** per room for the stay (true) or per guest (false), as nexon's isPerRoom */
  perRoom: boolean;
  images: string[];
  validFrom: ISODate;
  validTo: ISODate;
}

/** A holiday package (nexon `Ads_Packages`): a stay with inclusions and an itinerary. */
export interface HolidayPackageInput {
  name: string;
  description: string;
  inclusions: string;
  itinerary: string;
  /** who it is for, as typed ("2 adults") */
  guests: string;
  days: number;
  nights: number;
  price: number;
  /** the room type slot it includes ("1".."12") */
  roomSlot: string;
  images: string[];
  validFrom: ISODate;
  validTo: ISODate;
}

export type MealPlanView = MealPlanInput & { id: string; createdAt: string };
export type HolidayPackageView = HolidayPackageInput & { id: string; createdAt: string };

const text = (v: unknown) => (v === undefined || v === null ? "" : String(v));
const whole = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const images = (v: unknown) => (Array.isArray(v) ? v.map(String).filter(Boolean) : typeof v === "string" && v ? [v] : []);

/**
 * The two kinds of package in nexon's field names and value types, so the old engine and nexon's
 * dashboard keep reading them: prices, days and nights as text (as nexon's dashboard sent them),
 * dates as "YYYY-MM-DD", the creation time as Python's str(datetime).
 */
export class NexonPackages {
  /** "PLAN" / "ADPACKAGE" + yyyymmdd + a 5-digit count, as nexon numbers them */
  static nextId(prefix: string, taken: string[]): string {
    const max = taken.reduce((m, id) => Math.max(m, Number(id.slice(prefix.length)) || 0), 0);
    return prefix + String(max + 1).padStart(5, "0");
  }

  /** Python's str(datetime.now()): "2026-12-17 10:59:37.005000" (UTC) */
  static createdAt(now: Date): string {
    return now.toISOString().replace("T", " ").replace("Z", "000");
  }

  static mealDoc(input: MealPlanInput): Doc {
    return {
      packageName: input.name,
      packageDesc: input.description,
      packagePrice: String(input.price),
      packageImage: input.images,
      planStart: input.validFrom,
      planEnd: input.validTo,
      isPerRoom: input.perRoom,
    };
  }

  static mealView(doc: Doc): MealPlanView {
    return {
      id: text(doc.planId),
      name: text(doc.packageName),
      description: text(doc.packageDesc),
      price: whole(doc.packagePrice),
      perRoom: doc.isPerRoom === true || doc.isPerRoom === "true",
      images: images(doc.packageImage),
      validFrom: text(doc.planStart),
      validTo: text(doc.planEnd),
      createdAt: text(doc.planCreatedAt),
    };
  }

  static holidayDoc(input: HolidayPackageInput): Doc {
    return {
      packageName: input.name,
      packageDesc: input.description,
      packageInclusion: input.inclusions,
      packageItinerary: input.itinerary,
      packageguests: input.guests,
      NoofDays: String(input.days),
      NoofNight: String(input.nights),
      packagePrice: String(input.price),
      packageImage: input.images,
      roomTypeProvided: input.roomSlot,
      packageStart: input.validFrom,
      packageEnd: input.validTo,
    };
  }

  static holidayView(doc: Doc): HolidayPackageView {
    return {
      id: text(doc.packageId),
      name: text(doc.packageName),
      description: text(doc.packageDesc),
      inclusions: text(doc.packageInclusion),
      itinerary: text(doc.packageItinerary),
      guests: text(doc.packageguests),
      // old rows hold free text here; a number that can't be read shows as 0
      days: whole(doc.NoofDays),
      nights: whole(doc.NoofNight),
      price: whole(doc.packagePrice),
      roomSlot: text(doc.roomTypeProvided),
      images: images(doc.packageImage),
      validFrom: text(doc.packageStart),
      validTo: text(doc.packageEnd),
      createdAt: text(doc.packageCreatedAt),
    };
  }
}
