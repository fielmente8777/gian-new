import { ConflictError, ForbiddenError, NotFoundError } from "../../../shared/errors/http-errors.js";
import { BusinessDay } from "../../../shared/utils/business-day.js";
import type { MediaUrls } from "../../../integrations/aws/media-urls.js";
import type { AuthContext } from "../../auth/index.js";
import { AMENITIES, AMENITY_GROUPS, MAX_ROOM_PHOTOS, MAX_ROOM_TYPES, ROOM_SLOTS } from "../constants/room-catalog.js";
import { RoomMapper } from "../mappers/room.mapper.js";
import type { PropertyKey, RoomInput, RoomStore, RoomView } from "../types/rooms.types.js";

/** feature flag a team member needs to change rooms (owners always may) */
const ROOMS_PERMISSION = "bookingEngine";

/**
 * Room types of a property (phase 1: nexon's `Rooms`, so the live engine shows every change).
 * Fixes over nexon's /room/*: rooms are found by their own id (not by type, which two rooms of
 * one property can share), edits change only what was sent, room numbers follow the number of
 * rooms, amenities are stored as the keys the engine reads, and a room with upcoming bookings
 * can't be deleted.
 */
export class RoomsService {
  constructor(
    private readonly store: RoomStore,
    private readonly now: () => Date = () => new Date(),
    private readonly mediaUrls?: MediaUrls,
  ) {}

  /** photo links go out, and are saved, as CloudFront links (old S3 ones converted) */
  private cdn = (links: readonly string[]): string[] => (this.mediaUrls ? links.map((l) => this.mediaUrls!.toPublic(l)) : [...links]);

  private view = (doc: Parameters<typeof RoomMapper.toView>[0]): RoomView => {
    const room = RoomMapper.toView(doc);
    return { ...room, photos: this.cdn(room.photos) };
  };

  catalog() {
    return {
      maxRoomTypes: MAX_ROOM_TYPES,
      maxPhotos: MAX_ROOM_PHOTOS,
      roomTypes: Object.entries(ROOM_SLOTS).map(([slot, name]) => ({ slot, name })),
      amenityGroups: AMENITY_GROUPS.map((g) => ({
        ...g,
        amenities: AMENITIES.filter((x) => x.group === g.id).map(({ key, label }) => ({ key, label })),
      })),
    };
  }

  async list(ctx: AuthContext, hid: string): Promise<RoomView[]> {
    const key = RoomsService.view(ctx, hid);
    return (await this.store.list(key)).map(this.view);
  }

  async get(ctx: AuthContext, hid: string, id: string): Promise<RoomView> {
    const key = RoomsService.view(ctx, hid);
    return this.view(await this.find(key, id));
  }

  /** The new room takes the first free slot; a property has at most 12 room types until phase 2. */
  async create(ctx: AuthContext, hid: string, input: RoomInput): Promise<RoomView> {
    const key = RoomsService.edit(ctx, hid);
    const used = new Set((await this.store.list(key)).map((r) => String(r.roomType)));
    if (input.slot && used.has(input.slot)) throw RoomsService.slotTaken();
    const slot = input.slot ?? Object.keys(ROOM_SLOTS).find((s) => !used.has(s));
    if (!slot) throw RoomsService.limitError();

    const id = await this.store.insert(
      RoomMapper.newDocument(key.ndid, key.hid, slot, { ...input, photos: this.cdn(input.photos) }, RoomsService.who(ctx), this.now()),
    );
    // two rooms added at the same moment can pick the same slot: the later one is undone
    const users = await this.store.slotUsers(key, slot);
    if (users.length > 1 && users[0] !== id) {
      await this.store.remove(key, id);
      throw new ConflictError("Another room was added at the same time. Please save again.", { code: "ROOM_SLOT_TAKEN" });
    }
    return this.view(await this.find(key, id));
  }

  async update(ctx: AuthContext, hid: string, id: string, input: Partial<RoomInput>): Promise<RoomView> {
    const key = RoomsService.edit(ctx, hid);
    const current = this.view(await this.find(key, id));
    if (input.slot !== undefined && input.slot !== current.slot) {
      // bookings point at the type, so it can only change while nobody is booked into it
      if ((await this.store.slotUsers(key, input.slot)).length > 0) throw RoomsService.slotTaken();
      const booked = await this.store.upcomingBookings(key, current.slot, BusinessDay.of(this.now()));
      if (booked > 0) {
        throw new ConflictError(`${current.name} has upcoming bookings, so its room type can't change now`, { code: "ROOM_HAS_BOOKINGS" });
      }
    }
    const set = RoomMapper.changes(current, input.photos ? { ...input, photos: this.cdn(input.photos) } : input);
    if (Object.keys(set).length > 0) Object.assign(set, { updatedAt: this.now(), updatedBy: RoomsService.who(ctx) });
    if (Object.keys(set).length > 0 && !(await this.store.update(key, id, set))) throw RoomsService.notFound();
    return this.view(await this.find(key, id));
  }

  /** Refused while guests are booked into this room type (checking out today or later). */
  async remove(ctx: AuthContext, hid: string, id: string): Promise<RoomView> {
    const key = RoomsService.edit(ctx, hid);
    const room = this.view(await this.find(key, id));
    const booked = await this.store.upcomingBookings(key, room.slot, BusinessDay.of(this.now()));
    if (booked > 0) {
      throw new ConflictError(
        `${room.name} has ${booked} upcoming booking${booked === 1 ? "" : "s"}. Set its rooms to 0 in the calendar instead of deleting it.`,
        { code: "ROOM_HAS_BOOKINGS", details: [{ field: "bookings", message: String(booked) }] },
      );
    }
    if (!(await this.store.remove(key, id))) throw RoomsService.notFound();
    return room;
  }

  /** who made a change: the staff member working in the account, else the signed-in user */
  private static who(ctx: AuthContext): string {
    return ctx.actor?.email ?? ctx.email;
  }

  private async find(key: PropertyKey, id: string) {
    const doc = await this.store.findById(key, id);
    if (!doc) throw RoomsService.notFound();
    return doc;
  }

  /** anyone who may open the property sees its rooms */
  private static view(ctx: AuthContext, hid: string): PropertyKey {
    if (!ctx.canOpenProperty(hid)) {
      throw new ForbiddenError("You don't have access to this property", { code: "PROPERTY_ACCESS_DENIED" });
    }
    return { ndid: ctx.ndid, hid };
  }

  /** changing rooms: the owner, or a team member with Booking engine access at this property */
  private static edit(ctx: AuthContext, hid: string): PropertyKey {
    const key = RoomsService.view(ctx, hid);
    if (!ctx.isAdmin && !ctx.can(ROOMS_PERMISSION, hid)) {
      throw new ForbiddenError("You need Booking engine access to change rooms", { code: "PERMISSION_DENIED" });
    }
    return key;
  }

  private static notFound(): NotFoundError {
    return new NotFoundError("This room was not found", { code: "ROOM_NOT_FOUND" });
  }

  private static slotTaken(): ConflictError {
    return new ConflictError("This property already has a room of this type", { code: "ROOM_SLOT_TAKEN" });
  }

  private static limitError(): ConflictError {
    return new ConflictError(`A property can have up to ${MAX_ROOM_TYPES} room types for now`, { code: "ROOM_TYPE_LIMIT" });
  }
}
