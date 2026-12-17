import { HotelSettings } from "../domain/nexon-hotel.js";
import { type HolidayPackageInput, type MealPlanInput, NexonPackages } from "../domain/nexon-packages.js";
import { type CalendarRoom, MAX_NIGHT_PRICE, RateCalendar } from "../domain/rate-calendar.js";
import { StayDates } from "../domain/stay-dates.js";
import { EngineError } from "../errors/engine.errors.js";
import type { BookingFilter, DeskStore, PackageKind } from "../repositories/desk.repository.js";
import type { HotelStore } from "../repositories/hotel.repository.js";
import type { ISODate } from "../types/engine.types.js";
import { HotelPaymentsError, type PaymentsLedger, type PaymentsPage } from "./hotel-payments.js";
import { TIMEZONE } from "./hotel-catalog.service.js";

type Doc = Record<string, unknown>;

/** How far ahead prices and inventory can be set: two years. */
const MAX_DAYS_AHEAD = 730;
/** The most nights one change may touch per room type. */
const MAX_NIGHTS_PER_CHANGE = 400;

/** One room type's change: dated values, or one value over a date range (optionally some weekdays only). */
export interface CalendarChange {
  slot: string;
  values?: Record<ISODate, number>;
  range?: { from: ISODate; to: ISODate; weekdays?: number[]; value: number };
}

/** The hotel's payment status names for the list filter, and nexon's spellings of each. */
export const BOOKING_STATUSES: Record<string, string[]> = {
  pending: ["PENDING", "Pending", "pending"],
  part_paid: ["ADVANCED"],
  paid: ["SUCCESS", "Paid"],
  pay_at_hotel: ["PAY_AT_HOTEL"],
  cancelled: ["CANCELLED"],
};

export interface BookingListQuery {
  status?: keyof typeof BOOKING_STATUSES;
  from?: ISODate;
  to?: ISODate;
  ref?: string;
  slot?: string;
  page: number;
  limit: number;
}

export interface BookingDeskDeps {
  store: DeskStore;
  hotels: HotelStore;
  ledger: PaymentsLedger;
  now: () => Date;
  /** who changed what (prices, inventory, packages), for the logs */
  audit: (event: Doc) => void;
}

/**
 * The hotel's side of the booking engine, replacing nexon's dashboard routes: the price and
 * inventory calendar, meal plans and holiday packages, the bookings list and the Razorpay
 * payments. Everything stays in nexon's collections and shapes (DeskStore), so the old engine,
 * the new engine and the dashboard read the same data.
 */
export class BookingDeskService {
  constructor(private readonly deps: BookingDeskDeps) {}

  private today(): ISODate {
    return StayDates.today(TIMEZONE, this.deps.now());
  }

  // ---------- price and inventory calendar ----------

  /** `days` nights from `from` (default today) for every room type: price and rooms left. */
  async calendar(ndid: string, hid: string, from: ISODate | undefined, days: number) {
    const start = from ?? this.today();
    const dates = RateCalendar.dates(start, days);
    const rooms: CalendarRoom[] = (await this.deps.store.rooms(ndid, hid)).map((room) => RateCalendar.room(room, dates));
    return {
      from: start,
      to: dates[dates.length - 1],
      prev: StayDates.addDays(start, -days),
      next: StayDates.addDays(start, days),
      rooms,
    };
  }

  /** Sets nightly prices (whole rupees). Returns how many nights changed per room type. */
  async setPrices(ndid: string, hid: string, changes: CalendarChange[], by: string) {
    const rooms = await this.deps.store.rooms(ndid, hid);
    const plan = changes.map((change) => {
      const room = rooms.find((r) => String(r.roomType) === change.slot);
      if (!room) throw EngineError.roomTypeNotFound(change.slot);
      const values = this.expand(change);
      for (const price of Object.values(values)) {
        if (!Number.isInteger(price) || price < 0 || price > MAX_NIGHT_PRICE) {
          throw EngineError.invalidCalendar(`A price must be whole rupees from 0 to ${MAX_NIGHT_PRICE}.`);
        }
      }
      // a weekend-format room keeps charging what it charges today on the nights not set here
      const keep = RateCalendar.weekendFill(room, this.today());
      return { slot: change.slot, values, prices: { ...keep, ...values }, dropWeekendFormat: RateCalendar.isWeekendFormat(room) };
    });
    for (const p of plan) {
      if (!(await this.deps.store.setPrices(ndid, hid, p.slot, p.prices, p.dropWeekendFormat))) throw EngineError.roomTypeNotFound(p.slot);
    }
    const changed = plan.map((p) => ({ slot: p.slot, nights: Object.keys(p.values).length }));
    this.deps.audit({ ndid, hid, by, changed, what: "prices" });
    return { changed };
  }

  /** Sets rooms left per night (0 up to the room type's total). */
  async setInventory(ndid: string, hid: string, changes: CalendarChange[], by: string) {
    const rooms = await this.deps.store.rooms(ndid, hid);
    const plan = changes.map((change) => {
      const room = rooms.find((r) => String(r.roomType) === change.slot);
      if (!room) throw EngineError.roomTypeNotFound(change.slot);
      const units = RateCalendar.room(room, []).units;
      const values = this.expand(change);
      for (const left of Object.values(values)) {
        if (!Number.isInteger(left) || left < 0 || left > units) {
          throw EngineError.invalidCalendar(`Rooms left must be a whole number from 0 to ${units} for this room type.`);
        }
      }
      return { slot: change.slot, values };
    });
    for (const p of plan) {
      if (!(await this.deps.store.setInventory(ndid, hid, p.slot, p.values))) throw EngineError.roomTypeNotFound(p.slot);
    }
    const changed = plan.map((p) => ({ slot: p.slot, nights: Object.keys(p.values).length }));
    this.deps.audit({ ndid, hid, by, changed, what: "inventory" });
    return { changed };
  }

  /** dated values, or a range turned into dated values; only today up to two years ahead */
  private expand(change: CalendarChange): Record<ISODate, number> {
    const out: Record<ISODate, number> = { ...change.values };
    if (change.range) {
      const { from, to, weekdays, value } = change.range;
      if (to < from) throw EngineError.invalidCalendar("The range ends before it starts.");
      const nights = StayDates.nights(from, to) + 1;
      if (nights > MAX_NIGHTS_PER_CHANGE) throw EngineError.invalidCalendar(`Change at most ${MAX_NIGHTS_PER_CHANGE} nights at once.`);
      for (const date of RateCalendar.dates(from, nights)) {
        // weekdays: 0 = Sunday … 6 = Saturday
        if (!weekdays?.length || weekdays.includes(new Date(`${date}T00:00:00Z`).getUTCDay())) out[date] = value;
      }
    }
    const dates = Object.keys(out);
    if (!dates.length) throw EngineError.invalidCalendar("Choose at least one night.");
    if (dates.length > MAX_NIGHTS_PER_CHANGE) throw EngineError.invalidCalendar(`Change at most ${MAX_NIGHTS_PER_CHANGE} nights at once.`);
    const first = this.today();
    const last = StayDates.addDays(first, MAX_DAYS_AHEAD);
    for (const date of dates) {
      if (!StayDates.isDate(date)) throw EngineError.invalidCalendar(`${date} isn't a date (use YYYY-MM-DD).`);
      if (date < first || date > last) throw EngineError.invalidCalendar("Only today up to two years ahead can be changed.");
    }
    return out;
  }

  // ---------- bookings ----------

  async bookings(ndid: string, hid: string, q: BookingListQuery) {
    const filter: BookingFilter = {
      statuses: q.status ? BOOKING_STATUSES[q.status] : undefined,
      from: q.from,
      to: q.to,
      ref: q.ref,
      slot: q.slot,
      skip: (q.page - 1) * q.limit,
      limit: q.limit,
    };
    const { items, total } = await this.deps.store.bookings(ndid, hid, filter);
    return { items, page: q.page, limit: q.limit, total };
  }

  async booking(ndid: string, hid: string, ref: string): Promise<Doc> {
    const booking = await this.deps.store.booking(ndid, hid, ref);
    if (!booking) throw EngineError.bookingNotFound();
    return booking;
  }

  // ---------- meal plans and holiday packages ----------

  async packages(kind: PackageKind, ndid: string, hid: string) {
    const docs = await this.deps.store.packages(kind, ndid, hid);
    return docs.map((d) => (kind === "meal" ? NexonPackages.mealView(d) : NexonPackages.holidayView(d)));
  }

  async createPackage(kind: PackageKind, ndid: string, hid: string, input: MealPlanInput | HolidayPackageInput, by: string) {
    await this.checkPackage(kind, ndid, hid, input);
    const now = this.deps.now();
    // nexon numbers ids by the server's day: PLAN / ADPACKAGE + yyyymmdd + count
    const prefix = (kind === "meal" ? "PLAN" : "ADPACKAGE") + now.toISOString().slice(0, 10).replaceAll("-", "");
    const id = NexonPackages.nextId(prefix, await this.deps.store.packageIdsLike(kind, prefix));
    const fields = kind === "meal" ? NexonPackages.mealDoc(input as MealPlanInput) : NexonPackages.holidayDoc(input as HolidayPackageInput);
    const doc =
      kind === "meal"
        ? { ndid, hId: hid, planId: id, ...fields, planCreatedAt: NexonPackages.createdAt(now) }
        : { ndid, hId: hid, packageId: id, ...fields, packageCreatedAt: NexonPackages.createdAt(now) };
    await this.deps.store.insertPackage(kind, doc);
    this.deps.audit({ ndid, hid, by, what: `${kind} package created`, id });
    return kind === "meal" ? NexonPackages.mealView(doc) : NexonPackages.holidayView(doc);
  }

  async updatePackage(kind: PackageKind, ndid: string, hid: string, id: string, input: MealPlanInput | HolidayPackageInput, by: string) {
    await this.checkPackage(kind, ndid, hid, input);
    const fields = kind === "meal" ? NexonPackages.mealDoc(input as MealPlanInput) : NexonPackages.holidayDoc(input as HolidayPackageInput);
    if (!(await this.deps.store.updatePackage(kind, ndid, hid, id, fields))) throw EngineError.packageNotFound();
    this.deps.audit({ ndid, hid, by, what: `${kind} package changed`, id });
    const doc = await this.deps.store.package(kind, ndid, hid, id);
    if (!doc) throw EngineError.packageNotFound();
    return kind === "meal" ? NexonPackages.mealView(doc) : NexonPackages.holidayView(doc);
  }

  async deletePackage(kind: PackageKind, ndid: string, hid: string, id: string, by: string): Promise<void> {
    if (!(await this.deps.store.deletePackage(kind, ndid, hid, id))) throw EngineError.packageNotFound();
    this.deps.audit({ ndid, hid, by, what: `${kind} package deleted`, id });
  }

  private async checkPackage(kind: PackageKind, ndid: string, hid: string, input: MealPlanInput | HolidayPackageInput): Promise<void> {
    if (input.validTo < input.validFrom) throw EngineError.invalidPackage("The end date is before the start date.");
    if (kind === "holiday") {
      const slot = (input as HolidayPackageInput).roomSlot;
      const rooms = await this.deps.store.rooms(ndid, hid);
      if (!rooms.some((r) => String(r.roomType) === slot)) throw EngineError.invalidPackage("Choose one of the property's room types.");
    }
  }

  // ---------- Razorpay payments (the hotel's own account) ----------

  private async keys(ndid: string, hid: string) {
    const setup = await this.deps.hotels.setup(ndid, hid);
    if (!setup) throw EngineError.propertyNotFound();
    return new HotelSettings(setup).razorpay;
  }

  /** One page of payments, newest first. `connected: false` when the property has no Razorpay keys. */
  async payments(ndid: string, hid: string, skip: number, count: number): Promise<PaymentsPage & { connected: boolean }> {
    const keys = await this.keys(ndid, hid);
    if (!keys) return { connected: false, count: 0, items: [] };
    try {
      return { connected: true, ...(await this.deps.ledger.payments(keys, skip, count)) };
    } catch (err) {
      throw BookingDeskService.gateway(err);
    }
  }

  /** A payment (pay_…) or an order (order_…) in the hotel's Razorpay account. */
  async payment(ndid: string, hid: string, id: string): Promise<Doc> {
    const keys = await this.keys(ndid, hid);
    if (!keys) throw EngineError.gatewayError("this property has no Razorpay keys saved.");
    let found: Doc | null;
    try {
      found = await this.deps.ledger.find(keys, id);
    } catch (err) {
      throw BookingDeskService.gateway(err);
    }
    if (!found) throw EngineError.gatewayError(`no payment or order ${id} in this account.`);
    return found;
  }

  private static gateway(err: unknown): Error {
    if (err instanceof HotelPaymentsError) return EngineError.gatewayError(err.message);
    return err instanceof Error ? err : new Error(String(err));
  }
}
