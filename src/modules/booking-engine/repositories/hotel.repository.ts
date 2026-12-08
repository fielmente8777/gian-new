import mongoose, { Types } from "mongoose";

import type { EngineDetails, HotelProfile, HotelSetup, NexonRoom } from "../domain/nexon-hotel.js";
import { EngineSettingsRules } from "../domain/engine-settings.js";
import type { ISODate } from "../types/engine.types.js";
import { EngineSettingsRepository, type EngineSettingsStore } from "./engine-settings.repository.js";

/** A short list entry for "Choose a location". */
export interface HotelListing {
  hid: string;
  name: string;
  city: string;
  photo?: string;
}

/** What the booking engine reads and writes of a hotel's nexon data. Tests use a fake. */
/** A hotel in the Eazotel-wide search (the engine's home page). */
export interface HotelSearchHit extends HotelListing {
  ndid: string;
}

/** A property with an engine, for the console's hotel search screen. */
export interface DirectoryEntry extends HotelSearchHit {
  /** has rooms set up */
  bookable: boolean;
}

export interface HotelStore {
  /** Hotels whose name or city matches, that have rooms set up; newest first. At most `limit`. */
  search(query: string, limit: number): Promise<HotelSearchHit[]>;
  /** Every property with its own engine settings and a name, newest first (at most 1,000). */
  directory(): Promise<DirectoryEntry[]>;
  setup(ndid: string, hid: string): Promise<HotelSetup | null>;
  listings(ndid: string): Promise<HotelListing[]>;
  rooms(ndid: string, hid: string): Promise<NexonRoom[]>;
  /** Takes `qty` rooms off every night, all or nothing. False when a night has too few left. */
  takeRooms(ndid: string, hid: string, slot: string, nights: ISODate[], qty: number): Promise<boolean>;
  /** Gives rooms back (cancelled or failed bookings), never above the room type's total. */
  giveRooms(ndid: string, hid: string, slot: string, nights: ISODate[], qty: number): Promise<void>;
}

/**
 * nexon's BookingEngineData, Zucks_profile and Rooms. Reads are scoped by ndid + hId; the only
 * write is Rooms.inventoryStatus.<date>, the same field nexon's engine keeps (rooms left that
 * night), changed with atomic conditional updates so two guests can't take the last room.
 */
export class HotelRepository implements HotelStore {
  constructor(private readonly settings: Pick<EngineSettingsStore, "own"> = new EngineSettingsRepository()) {}

  private get db() {
    return mongoose.connection;
  }

  async setup(ndid: string, hid: string): Promise<HotelSetup | null> {
    const engines = this.db.collection("BookingEngineData");
    // a property can also live as an override inside another property's document (multi-location)
    const doc = (await engines.findOne({ ndid, hId: hid })) ?? (await engines.findOne({ ndid, [`hotels.${hid}`]: { $exists: true } }));
    if (!doc) return null;
    // the CMS saves the footer (logo, contact) and social links per property: WebsiteData.hotels.<hid>,
    // mirrored to BookingEngineData.hotels.<hid>. Those are newer than Details, so they win.
    const site = await this.db
      .collection("WebsiteData")
      .findOne({ ndid }, { projection: { [`hotels.${hid}.Footer`]: 1, [`hotels.${hid}.Links`]: 1 } });
    const engineCopy = (doc.hotels as Record<string, Partial<EngineDetails>> | undefined)?.[hid];
    const siteCopy = (site?.hotels as Record<string, Partial<EngineDetails>> | undefined)?.[hid];
    // its own document: only the CMS copies of Footer and Links count; an override: the whole copy
    const ownDoc = doc.hId === hid;
    const onlyCms = (copy?: Partial<EngineDetails>) => (copy ? { Footer: copy.Footer, Links: copy.Links } : undefined);
    const details = HotelRepository.merge(
      HotelRepository.merge((doc.Details ?? {}) as EngineDetails, ownDoc ? onlyCms(engineCopy) : engineCopy),
      onlyCms(siteCopy),
    );
    const [profile, stored] = await Promise.all([
      this.db.collection("Zucks_profile").findOne(
        { uId: ndid },
        { projection: { hotelName: 1, hotelEmail: 1, hotelPhone: 1, currency: 1, domain: 1, hoteladdress: 1, hotels: 1 } },
      ) as Promise<HotelProfile | null>,
      this.settings.own(ndid, hid),
    ]);
    return {
      ndid,
      hid,
      details,
      profile,
      engine: EngineSettingsRules.withDefaults(stored?.settings),
      engineUpdatedAt: stored?.updatedAt ?? null,
      engineUpdatedBy: stored?.updatedBy ?? null,
      websiteLogo: details.Footer?.Logo || null,
    };
  }

  /** Lays `over` on `base`; Footer and Links field by field. Empty values never hide a filled one. */
  static merge(base: EngineDetails, over?: Partial<EngineDetails> | null): EngineDetails {
    if (!over || typeof over !== "object") return base;
    const filled = (o: object | undefined) =>
      Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== "" && v !== null && v !== undefined));
    const { Footer, Links, Gateway, Colors, ...rest } = over;
    return {
      ...base,
      ...filled(rest),
      Footer: { ...base.Footer, ...filled(Footer) },
      Links: { ...base.Links, ...filled(Links) },
      Gateway: { ...base.Gateway, ...filled(Gateway) },
      Colors: { ...base.Colors, ...filled(Colors) },
    };
  }

  async search(query: string, limit: number): Promise<HotelSearchHit[]> {
    // the search text is matched literally, never as a pattern
    const q = query.trim().slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const filter = q
      ? { $or: [{ "Details.HotelName": { $regex: q, $options: "i" } }, { "Details.Footer.City": { $regex: q, $options: "i" } }, { "Details.Footer.Address": { $regex: q, $options: "i" } }] }
      : {};
    const docs = await this.db
      .collection("BookingEngineData")
      .find({ ...filter, hId: { $type: "string" } }, { projection: { ndid: 1, hId: 1, "Details.HotelName": 1, "Details.Footer.City": 1, "Details.BgImage": 1 } })
      .sort({ _id: -1 })
      .limit(Math.max(80, limit))
      .toArray();
    if (!docs.length) return [];
    // only hotels that can actually be booked: they have rooms
    const withRooms = await this.db
      .collection("Rooms")
      .find({ $or: docs.map((d) => ({ ndid: d.ndid, hId: d.hId })) }, { projection: { ndid: 1, hId: 1 } })
      .limit(2000)
      .toArray();
    const bookable = new Set(withRooms.map((r) => `${r.ndid}|${r.hId}`));
    return docs
      .filter((d) => bookable.has(`${d.ndid}|${d.hId}`) && d.Details?.HotelName)
      .slice(0, limit)
      .map((d) => HotelRepository.hit(d));
  }

  async directory(): Promise<DirectoryEntry[]> {
    const docs = await this.db
      .collection("BookingEngineData")
      .find({ hId: { $type: "string" }, "Details.HotelName": { $type: "string", $ne: "" } }, { projection: { ndid: 1, hId: 1, "Details.HotelName": 1, "Details.Footer.City": 1, "Details.BgImage": 1 } })
      .sort({ _id: -1 })
      .limit(1000)
      .toArray();
    if (!docs.length) return [];
    const withRooms = await this.db
      .collection("Rooms")
      .aggregate<{ _id: { ndid: unknown; hId: unknown } }>([{ $group: { _id: { ndid: "$ndid", hId: "$hId" } } }])
      .toArray();
    const bookable = new Set(withRooms.map((r) => `${String(r._id.ndid)}|${String(r._id.hId)}`));
    return docs.map((d) => ({ ...HotelRepository.hit(d), bookable: bookable.has(`${d.ndid}|${d.hId}`) }));
  }

  private static hit(d: Record<string, unknown>): HotelSearchHit {
    const details = (d.Details ?? {}) as { HotelName?: unknown; Footer?: { City?: unknown }; BgImage?: unknown };
    return {
      ndid: String(d.ndid),
      hid: String(d.hId),
      name: String(details.HotelName ?? ""),
      city: String(details.Footer?.City ?? ""),
      photo: typeof details.BgImage === "string" ? details.BgImage : undefined,
    };
  }

  async listings(ndid: string): Promise<HotelListing[]> {
    const docs = await this.db
      .collection("BookingEngineData")
      .find({ ndid }, { projection: { hId: 1, "Details.HotelName": 1, "Details.Footer.City": 1, "Details.BgImage": 1, hotels: 1 } })
      .limit(50)
      .toArray();
    const out = new Map<string, HotelListing>();
    for (const d of docs) {
      if (typeof d.hId === "string" && d.hId) {
        out.set(d.hId, {
          hid: d.hId,
          name: String(d.Details?.HotelName ?? ""),
          city: String(d.Details?.Footer?.City ?? ""),
          photo: typeof d.Details?.BgImage === "string" ? d.Details.BgImage : undefined,
        });
      }
    }
    // properties kept as overrides inside another property's document
    for (const d of docs) {
      for (const [hid, o] of Object.entries((d.hotels ?? {}) as Record<string, Partial<EngineDetails>>)) {
        if (out.has(hid) || !/^\w{1,32}$/.test(hid)) continue;
        out.set(hid, {
          hid,
          name: String(o.HotelName ?? d.Details?.HotelName ?? ""),
          city: String(o.Footer?.City ?? d.Details?.Footer?.City ?? ""),
          photo: typeof (o.BgImage ?? d.Details?.BgImage) === "string" ? (o.BgImage ?? d.Details?.BgImage) : undefined,
        });
      }
    }
    return [...out.values()];
  }

  async rooms(ndid: string, hid: string): Promise<NexonRoom[]> {
    const docs = await this.db
      .collection("Rooms")
      .find(
        { ndid, hId: hid },
        { projection: { roomType: 1, roomName: 1, noOfRooms: 1, adult: 1, child: 1, price: 1, isWeekendFormat: 1, changedPrice: 1, inventoryStatus: 1 } },
      )
      .limit(50)
      .toArray();
    return (docs as unknown as NexonRoom[]).sort((a, b) => Number(a.roomType) - Number(b.roomType));
  }

  async takeRooms(ndid: string, hid: string, slot: string, nights: ISODate[], qty: number): Promise<boolean> {
    const rooms = this.db.collection("Rooms");
    const room = await rooms.findOne({ ndid, hId: hid, roomType: slot }, { projection: { noOfRooms: 1, inventoryStatus: 1 } });
    if (!room) return false;
    const total = Math.max(0, Math.floor(Number(room.noOfRooms) || 0));
    const done: string[] = [];
    for (const night of nights) {
      const path = `inventoryStatus.${night}`;
      const stored = (room.inventoryStatus as Record<string, unknown> | undefined)?.[night];
      // nexon leaves a date out until its first booking, and old rows may hold text: store a number first
      if (typeof stored !== "number") {
        const start = stored === undefined || stored === null ? total : Math.floor(Number(stored));
        await rooms.updateOne(
          { _id: room._id as Types.ObjectId, [path]: stored === undefined ? { $exists: false } : stored },
          { $set: { [path]: Number.isFinite(start) ? start : total } },
        );
      }
      const taken = await rooms.updateOne({ _id: room._id as Types.ObjectId, [path]: { $gte: qty } }, { $inc: { [path]: -qty } });
      if (taken.modifiedCount !== 1) {
        for (const back of done) await rooms.updateOne({ _id: room._id as Types.ObjectId }, { $inc: { [`inventoryStatus.${back}`]: qty } });
        return false;
      }
      done.push(night);
    }
    return true;
  }

  async giveRooms(ndid: string, hid: string, slot: string, nights: ISODate[], qty: number): Promise<void> {
    const rooms = this.db.collection("Rooms");
    const room = await rooms.findOne({ ndid, hId: hid, roomType: slot }, { projection: { noOfRooms: 1 } });
    if (!room) return;
    const total = Math.max(0, Math.floor(Number(room.noOfRooms) || 0));
    for (const night of nights) {
      const path = `inventoryStatus.${night}`;
      await rooms.updateOne(
        { _id: room._id as Types.ObjectId, [path]: { $type: "number", $lte: total - qty } },
        { $inc: { [path]: qty } },
      );
    }
  }
}
