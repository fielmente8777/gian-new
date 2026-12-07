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

/**
 * The Front Desk's room calendar on gian-new, over nexon's Rooms and Bookings in nexon's own
 * shapes, so the live booking engine and nexon read every change at once. Same results as
 * nexon's /frontdesk routes, with these fixes:
 * - a block or a room move is refused when the room is not free (nexon wrote over clashes);
 * - the room stock of the blocked days is changed in the same write as the block;
 * - a block is removed only when it is found exactly (nexon changed the stock either way).
 * Changing a stay's dates stays on nexon's /frontdesk/update-booking for now: it re-prices the
 * booking and can change its payment status, which must not be done differently.
 */
export class FrontDeskService {
  constructor(private readonly store: FrontDeskStore) {}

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
