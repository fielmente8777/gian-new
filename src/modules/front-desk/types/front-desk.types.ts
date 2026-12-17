/** A room block (nexon `Rooms.inMaintanance`): the room can't be sold from start to end, both included. */
export interface Block {
  roomNumber: string;
  reason: string;
  /** "YYYY-MM-DD" */
  start: string;
  end: string;
}

export interface FrontDeskRoomType {
  /** nexon's room type slot */
  roomType: string;
  name: string;
  /** the hotel's own type name, or null */
  typeName: string | null;
  units: number;
  roomNumbers: string[];
  blocks: Block[];
}

/** A stay as the front desk sees it (nexon `Bookings`, cleaned). */
export interface FrontDeskBooking {
  bookingId: string;
  checkIn: string;
  checkOut: string;
  roomNumbers: string[];
  guest: { name: string | null; phone: string | null; email: string | null };
  adults: number;
  children: number;
  /** booked room types: [{ roomType, qty }] */
  booked: { roomType: string; qty: number }[];
  paymentStatus: string | null;
  total: number | null;
  paid: number | null;
  checkedIn: boolean;
  checkedOut: boolean;
  createdVia: string | null;
}

export interface FrontDeskView {
  rooms: FrontDeskRoomType[];
  bookings: FrontDeskBooking[];
}

export interface PropertyKey {
  ndid: string;
  hid: string;
}

/** nexon's Rooms / Bookings, as far as the front desk reads and writes them. */
export interface FrontDeskStore {
  rooms(key: PropertyKey): Promise<RoomRow[]>;
  /** stays that check out on or after `fromDay` */
  bookings(key: PropertyKey, fromDay: string): Promise<BookingRow[]>;
  booking(key: PropertyKey, bookingId: string): Promise<BookingRow | null>;
  /** adds a block to the room type holding `roomNumber`, and sets the stock of these days */
  addBlock(key: PropertyKey, block: StoredBlock, stock: Record<string, number>): Promise<boolean>;
  /** removes exactly this stored block, and sets the stock of these days */
  removeBlock(key: PropertyKey, block: StoredBlock, stock: Record<string, number>): Promise<boolean>;
  /** moves a booking from one room number to another (same dates) */
  moveBookingRoom(key: PropertyKey, bookingId: string, fromRoom: string | null, toRoom: string): Promise<boolean>;
  /**
   * New nights (and rooms) for a stay, only if it still has the dates and rooms it was read with
   * (false = it changed meanwhile). `set` holds nexon field paths; `change` is added to stayChanges.
   */
  changeStay(key: PropertyKey, bookingId: string, expect: { checkIn: string; checkOut: string; roomNumbers: string[] }, set: Record<string, unknown>, change: StayChange): Promise<boolean>;
  /** rooms of a type taken on `take` nights and given back on `give` nights (never below 0 or above the room count) */
  shiftStock(key: PropertyKey, slot: string, take: string[], give: string[], qty: number): Promise<void>;
}

/** One change of a stay's nights, kept on the booking (stayChanges). */
export interface StayChange {
  at: Date;
  by: string | null;
  from: { checkIn: string; checkOut: string; roomNumbers: string[]; total: number | null };
  to: { checkIn: string; checkOut: string; roomNumbers: string[]; total: number | null };
}

/** What a stay costs at today's prices, in whole rupees (the booking engine's rules). */
export type StayPricing = (
  ndid: string,
  hid: string,
  checkIn: string,
  checkOut: string,
  booked: { slot: string; qty: number }[],
) => Promise<{ principal: number; tax: number; total: number }>;

/** a block exactly as nexon stores it */
export interface StoredBlock {
  roomNumber: string;
  Message: string;
  start: string;
  end: string;
}

export interface RoomRow {
  roomType?: unknown;
  roomName?: unknown;
  roomTypeName?: unknown;
  roomTypeLabel?: unknown;
  noOfRooms?: unknown;
  roomNumbers?: unknown;
  inMaintanance?: unknown;
  inventoryStatus?: unknown;
}

export interface BookingRow {
  bookingId?: unknown;
  checkIn?: unknown;
  checkOut?: unknown;
  roomNumbers?: unknown;
  guestInfo?: { guestName?: unknown; Phone?: unknown; EmailId?: unknown } | null;
  Adults?: unknown;
  Kids?: unknown;
  Bookings?: unknown;
  payment?: { Status?: unknown } | null;
  price?: { Principal?: unknown; Tax?: unknown; Total?: unknown; amountPay?: unknown } | null;
  isCheckedIn?: unknown;
  checked_in?: unknown;
  isCheckedOut?: unknown;
  checked_out?: unknown;
  createdVia?: unknown;
  /** set on bookings made by the new engine */
  engine?: unknown;
}
