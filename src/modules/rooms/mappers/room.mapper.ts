import { AMENITIES, ROOM_SLOTS, amenityKeyFor, amenityLabelFor } from "../constants/room-catalog.js";
import type { RoomDocument, RoomInput, RoomView } from "../types/rooms.types.js";

/**
 * nexon `Rooms` document <-> RoomView / RoomInput. Old rows mix text and numbers ("2" and 2), so
 * reading accepts both. Writing uses nexon's own forms, exactly as its /room/create stored them:
 * counts and prices as text, `roomFacilities` with all 128 keys true/false, `isWeekendFormat` a
 * boolean. The live engine and nexon's price code read these fields.
 */
export class RoomMapper {
  static toView(doc: RoomDocument): RoomView {
    const changed = doc.changedPrice && typeof doc.changedPrice === "object" ? doc.changedPrice : {};
    const slot = String(doc.roomType ?? "");
    return {
      id: String(doc._id),
      hid: String(doc.hId ?? ""),
      slot,
      typeName: RoomMapper.text(doc.roomTypeLabel) || null,
      name: RoomMapper.text(doc.roomName) || doc.roomTypeName || ROOM_SLOTS[slot] || "Room",
      subheading: RoomMapper.text(doc.roomSubheading),
      description: RoomMapper.text(doc.roomDescription),
      adults: RoomMapper.count(doc.adult, 2),
      children: RoomMapper.count(doc.child, 0),
      units: RoomMapper.count(doc.noOfRooms, 1),
      roomNumbers: Array.isArray(doc.roomNumbers) ? doc.roomNumbers.map(String) : [],
      price: RoomMapper.count(doc.price, 0),
      weekendPricing: {
        enabled: doc.isWeekendFormat === true,
        weekday: RoomMapper.money(changed.weekday),
        weekend: RoomMapper.money(changed.weekend),
      },
      photos: Array.isArray(doc.roomImage) ? doc.roomImage.filter((u): u is string => typeof u === "string" && u !== "") : [],
      amenities: Array.isArray(doc.amenityNames)
        ? doc.amenityNames.filter((n): n is string => typeof n === "string" && n.trim() !== "")
        : RoomMapper.amenitiesOf(doc.roomFacilities).map(amenityLabelFor),
      tag: RoomMapper.text(doc.roomTag),
      createdAt: RoomMapper.date(doc.createdAt) ?? RoomMapper.idTime(doc._id),
      createdBy: RoomMapper.text(doc.createdBy) || null,
      updatedAt: RoomMapper.date(doc.updatedAt),
      updatedBy: RoomMapper.text(doc.updatedBy) || null,
    };
  }

  /** a MongoDB id holds the second it was made: the creation time of rooms saved before gian-new */
  private static idTime(id: unknown): string {
    const hex = String(id);
    return /^[a-f\d]{24}$/i.test(hex) ? new Date(parseInt(hex.slice(0, 8), 16) * 1000).toISOString() : new Date(0).toISOString();
  }

  private static date(value: unknown): string | null {
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
    if (typeof value === "string" && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
    return null;
  }

  /**
   * all 128 keys, true for the ones the picked names match (the live engine shows a key only when
   * it is true); names with no matching key are kept in `amenityNames` only
   */
  static facilities(names: readonly string[]): Record<string, boolean> {
    const on = new Set(names.map(amenityKeyFor).filter((k): k is string => Boolean(k)));
    return Object.fromEntries(AMENITIES.map((x) => [x.key, on.has(x.key)]));
  }

  /** room numbers for `units` rooms: existing ones kept in order, new ones continue from the slot's series */
  static roomNumbers(slot: string, units: number, existing: readonly string[] = []): string[] {
    const kept = existing.slice(0, units);
    const used = new Set(kept);
    // nexon numbers slot 1 as 101, 102 …; slot 12 as 1201, 1202 …
    let next = Number(slot) * 100 + 1;
    while (kept.length < units) {
      const candidate = String(next++);
      if (!used.has(candidate)) {
        kept.push(candidate);
        used.add(candidate);
      }
    }
    return kept;
  }

  /** a new room, in nexon's shape */
  static newDocument(ndid: string, hid: string, slot: string, input: RoomInput, by: string | null = null, at = new Date()): Record<string, unknown> {
    const price = String(input.price);
    return {
      ...(input.typeName ? { roomTypeLabel: input.typeName } : {}),
      createdAt: at,
      createdBy: by,
      hId: hid,
      ndid,
      roomType: slot,
      roomName: input.name,
      roomDescription: input.description,
      roomSubheading: input.subheading,
      child: String(input.children),
      adult: String(input.adults),
      noOfRooms: String(input.units),
      roomTypeName: ROOM_SLOTS[slot] ?? null,
      price,
      isWeekendFormat: false,
      changedPrice: { weekend: price, weekday: price },
      roomImage: [...input.photos],
      roomFacilities: RoomMapper.facilities(input.amenities),
      amenityNames: [...input.amenities],
      roomNumbers: RoomMapper.roomNumbers(slot, input.units),
      inMaintanance: [],
      roomTag: input.tag,
    };
  }

  /** the $set for an edit: only the fields given, in nexon's forms */
  static changes(current: RoomView, input: Partial<RoomInput>): Record<string, unknown> {
    const set: Record<string, unknown> = {};
    if (input.name !== undefined) set.roomName = input.name;
    if (input.typeName !== undefined) set.roomTypeLabel = input.typeName || null;
    if (input.subheading !== undefined) set.roomSubheading = input.subheading;
    if (input.description !== undefined) set.roomDescription = input.description;
    if (input.adults !== undefined) set.adult = String(input.adults);
    if (input.children !== undefined) set.child = String(input.children);
    if (input.units !== undefined) {
      set.noOfRooms = String(input.units);
      // nexon's edit never changed them, so a room that grew had too few numbers
      set.roomNumbers = RoomMapper.roomNumbers(current.slot, input.units, current.roomNumbers);
    }
    if (input.price !== undefined) set.price = String(input.price);
    if (input.photos !== undefined) set.roomImage = [...input.photos];
    if (input.amenities !== undefined) {
      set.roomFacilities = RoomMapper.facilities(input.amenities);
      set.amenityNames = [...input.amenities];
    }
    if (input.slot !== undefined && input.slot !== current.slot) {
      // the room numbers stay: the front desk may already use them
      set.roomType = input.slot;
      set.roomTypeName = ROOM_SLOTS[input.slot] ?? null;
    }
    if (input.tag !== undefined) set.roomTag = input.tag;
    return set;
  }

  private static amenitiesOf(value: unknown): string[] {
    if (!value || typeof value !== "object") return [];
    const facilities = value as Record<string, unknown>;
    return AMENITIES.filter((x) => facilities[x.key] === true || facilities[x.key] === "true").map((x) => x.key);
  }

  private static text(value: unknown): string {
    if (value === null || value === undefined) return "";
    const text = String(value).trim();
    return text === "undefined" || text === "null" ? "" : text;
  }

  private static count(value: unknown, fallback: number): number {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback;
  }

  private static money(value: unknown): number | null {
    const n = Number(value);
    return value === null || value === undefined || value === "" || !Number.isFinite(n) ? null : n;
  }
}
