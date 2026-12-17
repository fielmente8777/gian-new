/** A room type as the dashboard sees it (one nexon `Rooms` document, cleaned). */
export interface RoomView {
  id: string;
  hid: string;
  /** the room type, one of nexon's 12 slots "1".."12" (the live engine finds rooms by it) */
  slot: string;
  /** the hotel's own room type name ("Other" in the form), or null = the slot's standard name */
  typeName: string | null;
  /** the hotel's own name for it */
  name: string;
  subheading: string;
  description: string;
  adults: number;
  children: number;
  /** how many rooms of this type */
  units: number;
  roomNumbers: string[];
  /** base price per night, in rupees */
  price: number;
  /** what the live engine charges on weekdays/weekends when weekend pricing is on */
  weekendPricing: { enabled: boolean; weekday: number | null; weekend: number | null };
  /** photo links, the first is the cover */
  photos: string[];
  /** amenity names as the hotel picked them (rooms saved before: names of the keys that are on) */
  amenities: string[];
  tag: string;
  /** when it was added (stored, or read from the record's id for older rooms) */
  createdAt: string;
  createdBy: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

/** What a hotel sets on a room. */
export interface RoomInput {
  /** room type "1".."12"; on create, left out = the first free one */
  slot?: string;
  /** own room type name; null clears it */
  typeName?: string | null;
  name: string;
  subheading: string;
  description: string;
  adults: number;
  children: number;
  units: number;
  price: number;
  photos: string[];
  amenities: string[];
  tag: string;
}

/** The nexon `Rooms` fields gian-new reads or writes. Every other field is kept as it is. */
export interface RoomDocument {
  _id: unknown;
  ndid?: string;
  hId?: string;
  roomType?: string;
  roomTypeName?: string | null;
  roomName?: unknown;
  roomSubheading?: unknown;
  roomDescription?: unknown;
  adult?: unknown;
  child?: unknown;
  noOfRooms?: unknown;
  price?: unknown;
  isWeekendFormat?: unknown;
  changedPrice?: Record<string, unknown> | null;
  roomImage?: unknown;
  roomFacilities?: Record<string, unknown> | null;
  /** gian-new only: the amenity names as picked (nexon and the live engine read roomFacilities) */
  amenityNames?: unknown;
  /** gian-new only: the hotel's own room type name (nexon keeps using roomTypeName) */
  roomTypeLabel?: unknown;
  createdAt?: unknown;
  createdBy?: unknown;
  updatedAt?: unknown;
  updatedBy?: unknown;
  roomNumbers?: unknown;
  inMaintanance?: unknown;
  roomTag?: unknown;
}

export interface PropertyKey {
  ndid: string;
  hid: string;
}

export interface RoomStore {
  list(key: PropertyKey): Promise<RoomDocument[]>;
  findById(key: PropertyKey, id: string): Promise<RoomDocument | null>;
  /** inserts the document as given (nexon's shape); returns its id */
  insert(doc: Record<string, unknown>): Promise<string>;
  /** $set only these fields of this room of this property; false when no such room */
  update(key: PropertyKey, id: string, set: Record<string, unknown>): Promise<boolean>;
  remove(key: PropertyKey, id: string): Promise<boolean>;
  /** rooms of this property using this slot (more than one = a clash to undo) */
  slotUsers(key: PropertyKey, slot: string): Promise<string[]>;
  /** bookings of this property with this slot that check out on or after `fromDay` ("YYYY-MM-DD") */
  upcomingBookings(key: PropertyKey, slot: string, fromDay: string): Promise<number>;
}
