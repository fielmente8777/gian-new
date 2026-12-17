import type { ISODate } from "../types/engine.types.js";
import { type NexonRoom, NexonRoomRules } from "./nexon-hotel.js";
import { StayDates } from "./stay-dates.js";

/** The highest nightly price a hotel can set, in rupees. */
export const MAX_NIGHT_PRICE = 10_000_000;
/** How far ahead a weekend-format room's prices are written out when it gets its first date price. */
export const WEEKEND_FILL_DAYS = 400;

/** One night of a room type in the hotel's price and inventory calendar. */
export interface CalendarNight {
  date: ISODate;
  /** what the engine charges that night, in rupees (nexon's rules) */
  price: number;
  /** rooms still free that night (inventoryStatus, else every room) */
  left: number;
}

export interface CalendarRoom {
  /** nexon's hidden room type slot ("1".."12"): the key used to change prices and inventory */
  slot: string;
  name: string;
  /** rooms of this type */
  units: number;
  /** base price when a night has no price of its own, in rupees */
  basePrice: number;
  /** true while the room uses one weekday and one weekend price (nexon's weekend format) */
  weekendFormat: boolean;
  nights: CalendarNight[];
}

/**
 * The hotel's price and inventory calendar over nexon's Rooms, read exactly as the engine reads
 * it (NexonRoomRules). Prices are written as whole rupees, which nexon reads with int().
 */
export class RateCalendar {
  /** `days` dates from `from` */
  static dates(from: ISODate, days: number): ISODate[] {
    return Array.from({ length: days }, (_, i) => StayDates.addDays(from, i));
  }

  static room(room: NexonRoom & { roomName?: unknown; roomTypeLabel?: unknown }, dates: ISODate[]): CalendarRoom {
    const rules = new NexonRoomRules(room);
    return {
      slot: rules.slot,
      name: String(room.roomTypeLabel || room.roomName || `Room type ${rules.slot}`),
      units: rules.units,
      basePrice: NexonRoomRules.num(room.price),
      weekendFormat: RateCalendar.isWeekendFormat(room),
      nights: dates.map((date) => ({ date, price: rules.nightPrice(date) / 100, left: rules.unitsOn(date) })),
    };
  }

  static isWeekendFormat(room: NexonRoom): boolean {
    return room.isWeekendFormat === true || room.isWeekendFormat === "true";
  }

  /**
   * Setting a date price turns nexon's weekend format off; from then on a night without its own
   * price falls back to the base price. nexon did that silently, so every other night changed
   * price. These are the prices the room charges today for the coming nights, to be saved with
   * the change, so only the nights the hotel set change. Nights that already have a price are
   * left out.
   */
  static weekendFill(room: NexonRoom, from: ISODate, days = WEEKEND_FILL_DAYS): Record<ISODate, number> {
    if (!RateCalendar.isWeekendFormat(room)) return {};
    const rules = new NexonRoomRules(room);
    const own = room.changedPrice ?? {};
    const fill: Record<ISODate, number> = {};
    for (const date of RateCalendar.dates(from, days)) {
      if (own[date] === undefined) fill[date] = rules.nightPrice(date) / 100;
    }
    return fill;
  }
}
