import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../../shared/errors/http-errors.js";
import type { AuthContext } from "../../auth/index.js";
import type {
  Block,
  BookingRow,
  FrontDeskBooking,
  FrontDeskRoomType,
  FrontDeskStore,
  FrontDeskView,
  PropertyKey,
  RoomRow,
  StayPricing,
  StoredBlock,
} from "../types/front-desk.types.js";

const DAY_MS = 86_400_000;
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const daysFrom = (first: string, last: string) => {
  const out: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) out.push(d);
  return out;
};
const text = (v: unknown) => (v === null || v === undefined || String(v).trim() === "" || String(v) === "undefined" ? null : String(v).trim());
const num = (v: unknown) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : null);
const bool = (v: unknown) => v === true || String(v).toLowerCase() === "true";
const cancelled = (b: BookingRow) => ["CANCELLED", "CANCELED"].includes(String(b.payment?.Status ?? "").toUpperCase());

/** who may change the front desk: the owner, or a team member with Front desk access here */
const WRITE_PERMISSIONS = ["frontDesk"];
/** the longest stay the front desk can set */
const MAX_STAY_NIGHTS = 90;

/**
 * The Front Desk's room calendar on gian-new, over nexon's Rooms and Bookings in nexon's own
 * shapes, so the live booking engine and nexon read every change at once. Same results as
 * nexon's /frontdesk routes, with these fixes:
 * - a block or a room move is refused when the room is not free (nexon wrote over clashes);
 * - the room stock of the blocked days is changed in the same write as the block;
 * - a block is removed only when it is found exactly (nexon changed the stock either way).
 * - a stay's nights change (moved or extended) with the booking engine's own prices, and only the
 *   nights that change move the room stock (nexon's /frontdesk/update-booking).
 */
export class FrontDeskService {
  constructor(
    private readonly store: FrontDeskStore,
    /** the booking engine's prices; without it a stay keeps its price when its nights change */
    private readonly pricing: StayPricing | null = null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async view(ctx: AuthContext, hid: string, fromDay: string): Promise<FrontDeskView> {
    const key = FrontDeskService.read(ctx, hid);
    const [rooms, bookings] = await Promise.all([this.store.rooms(key), this.store.bookings(key, fromDay)]);
    return { rooms: rooms.map(FrontDeskService.roomType), bookings: bookings.map(FrontDeskService.booking).filter((b): b is FrontDeskBooking => b !== null) };
  }

  async addBlock(ctx: AuthContext, hid: string, roomNumber: string, first: string, last: string, reason: string): Promise<Block> {
    const key = FrontDeskService.write(ctx, hid);
    if (first > last) throw new BadRequestError("The last night is before the first", { code: "BLOCK_DATES_INVALID" });
    const rooms = await this.store.rooms(key);
    const room = FrontDeskService.roomOf(rooms, roomNumber);
    await this.assertFree(key, rooms, roomNumber, first, addDays(last, 1), null);
    const block: StoredBlock = { roomNumber, Message: reason, start: first, end: last };
    // nexon's add_inventory: one room less on each blocked day (never below 0)
    const stock = FrontDeskService.stock(room, daysFrom(first, last), -1);
    if (!(await this.store.addBlock(key, block, stock))) throw FrontDeskService.roomNotFound(roomNumber);
    return FrontDeskService.toBlock(block);
  }

  async removeBlock(ctx: AuthContext, hid: string, block: Block): Promise<void> {
    const key = FrontDeskService.write(ctx, hid);
    const rooms = await this.store.rooms(key);
    const room = FrontDeskService.roomOf(rooms, block.roomNumber);
    const stored = FrontDeskService.stored(block);
    if (!FrontDeskService.blocksOf(room).some((b) => FrontDeskService.same(b, stored))) {
      throw new NotFoundError("This block was not found (it may have been changed or removed already)", { code: "BLOCK_NOT_FOUND" });
    }
    // nexon's remove_inventory: one room more on each day, never above the room count; days
    // without a stock entry stay without one
    const stock = FrontDeskService.stock(room, daysFrom(block.start, block.end), +1);
    if (!(await this.store.removeBlock(key, stored, stock))) {
      throw new NotFoundError("This block was not found (it may have been changed or removed already)", { code: "BLOCK_NOT_FOUND" });
    }
  }

  /** a block to another room and/or nights, the same number of nights */
  async moveBlock(ctx: AuthContext, hid: string, block: Block, toRoom: string, first: string): Promise<Block> {
    const key = FrontDeskService.write(ctx, hid);
    const rooms = await this.store.rooms(key);
    FrontDeskService.roomOf(rooms, toRoom);
    const nights = Math.round((Date.parse(`${block.end}T00:00:00Z`) - Date.parse(`${block.start}T00:00:00Z`)) / DAY_MS);
    const last = addDays(first, nights);
    await this.assertFree(key, rooms, toRoom, first, addDays(last, 1), FrontDeskService.stored(block));
    await this.removeBlock(ctx, hid, block);
    return this.addBlock(ctx, hid, toRoom, first, last, block.reason);
  }

  /**
   * A stay to another room for the same nights (or a first room for a stay without one). The price
   * does not change, as with nexon (it prices by the booked room type, not the room).
   */
  async moveStay(ctx: AuthContext, hid: string, bookingId: string, fromRoom: string | null, toRoom: string): Promise<FrontDeskBooking> {
    const key = FrontDeskService.write(ctx, hid);
    const row = await this.store.booking(key, bookingId);
    const booking = row ? FrontDeskService.booking(row) : null;
    if (!booking) throw new NotFoundError("This booking was not found", { code: "BOOKING_NOT_FOUND" });
    if (cancelled(row!) || booking.checkedOut) {
      throw new ConflictError("A cancelled or checked-out stay can't be moved", { code: "BOOKING_NOT_MOVABLE" });
    }
    if (fromRoom && !booking.roomNumbers.includes(fromRoom)) {
      throw new ConflictError(`The stay is not in room ${fromRoom} any more`, { code: "BOOKING_ROOM_CHANGED" });
    }
    if (booking.roomNumbers.includes(toRoom)) throw new ConflictError(`The stay is already in room ${toRoom}`, { code: "BOOKING_ROOM_CHANGED" });
    const rooms = await this.store.rooms(key);
    FrontDeskService.roomOf(rooms, toRoom);
    await this.assertFree(key, rooms, toRoom, booking.checkIn, booking.checkOut, null, bookingId);
    if (!(await this.store.moveBookingRoom(key, bookingId, fromRoom, toRoom))) {
      throw new ConflictError("The stay changed meanwhile; reload and try again", { code: "BOOKING_ROOM_CHANGED" });
    }
    const after = await this.store.booking(key, bookingId);
    return FrontDeskService.booking(after!)!;
  }

  /**
   * New nights for a stay (moved on the calendar, or the check-out extended or brought forward),
   * optionally into another room. Replaces nexon /frontdesk/update-booking:
   * - every room of the stay must be free on the new nights (nexon wrote over clashes);
   * - an in-house guest keeps their arrival day: only the check-out can change;
   * - the price is worked out again with the booking engine's prices and tax for the booked room
   *   types; the amount paid stays, and the payment status follows it (paid in full, part paid,
   *   refund due). nexon marked a pending booking "part paid" whenever its price rose;
   * - only the nights that change move the room stock, for every room booked (nexon moved one);
   * - the change is kept on the booking (stayChanges: who, when, from, to).
   */
  async changeStay(
    ctx: AuthContext,
    hid: string,
    bookingId: string,
    change: { checkIn: string; checkOut: string; fromRoom?: string | null; toRoom?: string | null },
  ): Promise<FrontDeskBooking> {
    const key = FrontDeskService.write(ctx, hid);
    const row = await this.store.booking(key, bookingId);
    const booking = row ? FrontDeskService.booking(row) : null;
    if (!booking || !row) throw new NotFoundError("This booking was not found", { code: "BOOKING_NOT_FOUND" });
    if (cancelled(row) || booking.checkedOut) {
      throw new ConflictError("A cancelled or checked-out stay can't be changed", { code: "BOOKING_NOT_MOVABLE" });
    }
    const { checkIn, checkOut } = change;
    if (!isDay(checkIn) || !isDay(checkOut) || checkOut <= checkIn) {
      throw new BadRequestError("The check-out must be after the check-in", { code: "STAY_DATES_INVALID" });
    }
    const nights = Math.round((Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / DAY_MS);
    if (nights > MAX_STAY_NIGHTS) throw new BadRequestError(`A stay can be at most ${MAX_STAY_NIGHTS} nights`, { code: "STAY_DATES_INVALID" });
    if (booking.checkedIn && checkIn !== booking.checkIn) {
      throw new ConflictError("The guest is in house: only the check-out date can change", { code: "BOOKING_IN_HOUSE" });
    }

    // the rooms after the move: fromRoom leaves, toRoom joins (or a first room for a stay without one)
    let roomNumbers = [...booking.roomNumbers];
    const rooms = await this.store.rooms(key);
    if (change.toRoom) {
      if (change.fromRoom && !roomNumbers.includes(change.fromRoom)) {
        throw new ConflictError(`The stay is not in room ${change.fromRoom} any more`, { code: "BOOKING_ROOM_CHANGED" });
      }
      FrontDeskService.roomOf(rooms, change.toRoom);
      roomNumbers = roomNumbers.filter((r) => r !== change.fromRoom && r !== change.toRoom);
      roomNumbers.push(change.toRoom);
    }
    const datesChanged = checkIn !== booking.checkIn || checkOut !== booking.checkOut;
    const roomsChanged = roomNumbers.join(",") !== booking.roomNumbers.join(",");
    if (!datesChanged && !roomsChanged) return booking;
    for (const room of roomNumbers) await this.assertFree(key, rooms, room, checkIn, checkOut, null, bookingId);

    // the price for the new nights; a stay without booked room types (or without prices) keeps its price
    const booked = booking.booked.filter((b) => b.qty > 0);
    const paid = num(row.price?.amountPay) ?? 0;
    const set: Record<string, unknown> = { checkIn, checkOut, roomNumbers };
    let total = booking.total;
    if (datesChanged && booked.length && this.pricing) {
      let price: { principal: number; tax: number; total: number };
      try {
        price = await this.pricing(key.ndid, key.hid, checkIn, checkOut, booked.map((b) => ({ slot: b.roomType, qty: b.qty })));
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (code === "ROOM_TYPE_NOT_FOUND") throw new ConflictError("A booked room type no longer exists, so the new price can't be worked out", { code: "ROOM_TYPE_NOT_FOUND" });
        throw err;
      }
      const paise = (v: number) => Math.round(v * 100) / 100;
      total = paise(price.total);
      Object.assign(set, { "price.Principal": paise(price.principal), "price.Tax": paise(price.tax), "price.Total": total });
      const status = FrontDeskService.paymentStatusAfter(String(row.payment?.Status ?? ""), paid, total);
      if (status) set["payment.Status"] = status;
    }
    // a booking made by the new engine gives its rooms back on cancel by these dates
    if (datesChanged && row.engine) Object.assign(set, { "engine.request.checkIn": checkIn, "engine.request.checkOut": checkOut });

    const saved = await this.store.changeStay(
      key,
      bookingId,
      { checkIn: booking.checkIn, checkOut: booking.checkOut, roomNumbers: booking.roomNumbers },
      set,
      {
        at: this.now(),
        by: ctx.email ?? null,
        from: { checkIn: booking.checkIn, checkOut: booking.checkOut, roomNumbers: booking.roomNumbers, total: booking.total },
        to: { checkIn, checkOut, roomNumbers, total },
      },
    );
    if (!saved) throw new ConflictError("The stay changed meanwhile; reload and try again", { code: "BOOKING_ROOM_CHANGED" });

    // the room stock: only the nights that change, for each booked room type
    if (datesChanged) {
      const before = new Set(daysFrom(booking.checkIn, addDays(booking.checkOut, -1)));
      const after = new Set(daysFrom(checkIn, addDays(checkOut, -1)));
      const take = [...after].filter((d) => !before.has(d));
      const give = [...before].filter((d) => !after.has(d));
      for (const b of booked) await this.store.shiftStock(key, b.roomType, take, give, b.qty);
    }
    const after = await this.store.booking(key, bookingId);
    return FrontDeskService.booking(after!)!;
  }

  /**
   * The payment status once the total changes, from what was paid (whole rupees). A stay nothing
   * was paid for keeps its status (pending, pay at hotel); null = leave it.
   */
  static paymentStatusAfter(status: string, paid: number, total: number): string | null {
    if (!(paid > 0)) return null;
    if (paid > total) return "REFUND";
    if (paid === total) return "SUCCESS";
    return "ADVANCED";
  }

  // ── rules ───────────────────────────────────────────────────────────────

  /** refuses when `room` is taken on any night first … lastExclusive − 1 */
  private async assertFree(key: PropertyKey, rooms: RoomRow[], room: string, first: string, lastExclusive: string, ignoreBlock: StoredBlock | null, ignoreBooking?: string): Promise<void> {
    for (const b of FrontDeskService.blocksOf(FrontDeskService.roomOf(rooms, room))) {
      if (b.roomNumber !== room || (ignoreBlock && FrontDeskService.same(b, ignoreBlock))) continue;
      if (b.start < lastExclusive && b.end >= first) {
        throw new ConflictError(`Room ${room} is out of order then (${b.Message || "blocked"}, ${b.start} → ${b.end})`, { code: "ROOM_NOT_FREE" });
      }
    }
    for (const row of await this.store.bookings(key, first)) {
      const b = FrontDeskService.booking(row);
      if (!b || cancelled(row) || b.bookingId === ignoreBooking || !b.roomNumbers.includes(room)) continue;
      if (b.checkIn < lastExclusive && b.checkOut > first) {
        throw new ConflictError(`Room ${room} is booked then (${b.guest.name ?? b.bookingId}, ${b.checkIn} → ${b.checkOut})`, { code: "ROOM_NOT_FREE" });
      }
    }
  }

  /** the new stock of these days, the way nexon's add/remove_inventory work it out */
  private static stock(room: RoomRow, days: string[], change: -1 | 1): Record<string, number> {
    const units = Number(room.noOfRooms) || 0;
    const current = room.inventoryStatus && typeof room.inventoryStatus === "object" ? (room.inventoryStatus as Record<string, unknown>) : {};
    const out: Record<string, number> = {};
    for (const day of days) {
      const has = Object.prototype.hasOwnProperty.call(current, day);
      if (change < 0) out[day] = Math.max((has ? Number(current[day]) || 0 : units) - 1, 0);
      else if (has) out[day] = Math.min(units, (Number(current[day]) || 0) + 1);
    }
    return out;
  }

  private static roomOf(rooms: RoomRow[], roomNumber: string): RoomRow {
    const room = rooms.find((r) => Array.isArray(r.roomNumbers) && r.roomNumbers.map(String).includes(roomNumber));
    if (!room) throw FrontDeskService.roomNotFound(roomNumber);
    return room;
  }

  private static blocksOf(room: RoomRow): StoredBlock[] {
    return (Array.isArray(room.inMaintanance) ? room.inMaintanance : [])
      .filter((m) => m && isDay(m.start) && isDay(m.end))
      .map((m) => ({ roomNumber: String(m.roomNumber), Message: String(m.Message ?? ""), start: m.start, end: m.end }));
  }

  private static same(a: StoredBlock, b: StoredBlock): boolean {
    return a.roomNumber === b.roomNumber && a.Message === b.Message && a.start === b.start && a.end === b.end;
  }

  private static stored(block: Block): StoredBlock {
    return { roomNumber: block.roomNumber, Message: block.reason, start: block.start, end: block.end };
  }

  private static toBlock(b: StoredBlock): Block {
    return { roomNumber: b.roomNumber, reason: b.Message, start: b.start, end: b.end };
  }

  private static roomType(r: RoomRow): FrontDeskRoomType {
    const numbers = Array.isArray(r.roomNumbers) ? r.roomNumbers.map(String) : [];
    return {
      roomType: String(r.roomType ?? ""),
      name: text(r.roomName) ?? text(r.roomTypeName) ?? `Room type ${r.roomType}`,
      typeName: text(r.roomTypeLabel),
      units: Number(r.noOfRooms) || numbers.length,
      roomNumbers: numbers,
      blocks: FrontDeskService.blocksOf(r).map(FrontDeskService.toBlock),
    };
  }

  private static booking(b: BookingRow): FrontDeskBooking | null {
    if (!isDay(b.checkIn) || !isDay(b.checkOut) || b.bookingId == null) return null;
    return {
      bookingId: String(b.bookingId),
      checkIn: b.checkIn,
      checkOut: b.checkOut,
      roomNumbers: Array.isArray(b.roomNumbers) ? b.roomNumbers.map(String) : [],
      guest: { name: text(b.guestInfo?.guestName), phone: text(b.guestInfo?.Phone), email: text(b.guestInfo?.EmailId) },
      adults: num(b.Adults) ?? 0,
      children: num(b.Kids) ?? 0,
      booked: (Array.isArray(b.Bookings) ? b.Bookings : []).map((x) => ({ roomType: String(x?.RoomType ?? ""), qty: num(x?.Qty) ?? 0 })),
      paymentStatus: text(b.payment?.Status),
      total: num(b.price?.Total),
      paid: num(b.price?.amountPay),
      checkedIn: bool(b.isCheckedIn ?? b.checked_in),
      checkedOut: bool(b.isCheckedOut ?? b.checked_out),
      createdVia: text(b.createdVia),
    };
  }

  private static read(ctx: AuthContext, hid: string): PropertyKey {
    if (!ctx.canOpenProperty(hid)) throw new ForbiddenError("You don't have access to this property", { code: "PROPERTY_ACCESS_DENIED" });
    return { ndid: ctx.ndid, hid };
  }

  private static write(ctx: AuthContext, hid: string): PropertyKey {
    const key = FrontDeskService.read(ctx, hid);
    if (!ctx.isAdmin && !WRITE_PERMISSIONS.some((p) => ctx.can(p, hid))) {
      throw new ForbiddenError("You need Front desk access to change the room calendar", { code: "PERMISSION_DENIED" });
    }
    return key;
  }

  private static roomNotFound(room: string): NotFoundError {
    return new NotFoundError(`Room ${room} was not found at this property`, { code: "ROOM_NOT_FOUND" });
  }
}
