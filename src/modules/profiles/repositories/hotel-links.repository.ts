import mongoose from "mongoose";

import type { HotelLinks, HotelLinksPort } from "../types/profiles.types.js";

interface HotelLinksDocument {
  ndid?: string;
  websiteLink?: unknown;
  bookingEngineLink?: unknown;
}

/** Reads nexon's Zucks_hotellinks. Read-only: nexon writes it when a client is created. */
export class HotelLinksRepository implements HotelLinksPort {
  private get collection() {
    return mongoose.connection.collection<HotelLinksDocument>("Zucks_hotellinks");
  }

  async findByNdid(ndid: string): Promise<HotelLinks | null> {
    const doc = await this.collection.findOne({ ndid }, { projection: { _id: 0, websiteLink: 1, bookingEngineLink: 1 } });
    if (!doc) return null;
    return { website: HotelLinksRepository.link(doc.websiteLink), bookingEngine: HotelLinksRepository.link(doc.bookingEngineLink) };
  }

  /** nexon writes "None" (a string) when the plan has no website or no booking engine */
  private static link(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const text = value.trim();
    return text === "" || text.toLowerCase() === "none" ? null : text;
  }
}
