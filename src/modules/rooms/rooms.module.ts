import type { Router } from "express";

import { MediaUrls } from "../../integrations/aws/media-urls.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { RoomsController } from "./controllers/rooms.controller.js";
import { RoomMapper } from "./mappers/room.mapper.js";
import { RoomRepository } from "./repositories/room.repository.js";
import { RoomsRoutes } from "./routes/rooms.routes.js";
import { RoomsService } from "./services/rooms.service.js";
import type { RoomStore, RoomView } from "./types/rooms.types.js";

/** the dashboard's names of the 12 standard room types (its pages/BookingEngine/constants.js) */
const STANDARD_TYPES: Record<string, string> = {
  "1": "Deluxe", "2": "Super Deluxe", "3": "Suite", "4": "Premium", "5": "Premiere Retreat", "6": "Elite Suite",
  "7": "Grand Deluxe", "8": "Imperial Suite", "9": "Supreme Retreat", "10": "Royal Deluxe", "11": "Prestige Suite", "12": "Exclusive Retreat",
};

export interface RoomsModuleDeps {
  auth: AuthenticateMiddleware;
  /** turns old S3 photo links into CloudFront ones (media.eazotel.com) */
  mediaUrls?: MediaUrls;
  overrides?: { store?: RoomStore; now?: () => Date };
}

/** One room type's photos, for the property's photo library (website module). */
export interface RoomPhotos {
  id: string;
  name: string;
  /** the room type shown to guests: the hotel's own type name, else the standard one */
  type: string;
  photos: string[];
}

/** The booking engine's room types (phase 1: nexon's Rooms collection). See README.md. */
export class RoomsModule implements AppModule {
  readonly name = "rooms";
  readonly router: Router;
  /** every room type's photos of a property (CloudFront links), read-only, for other modules */
  readonly photos: (ndid: string, hid: string) => Promise<RoomPhotos[]>;
  /** every room type of a property as the dashboard sees it, photos as CloudFront links (booking engine) */
  readonly views: (ndid: string, hid: string) => Promise<RoomView[]>;

  constructor({ auth, mediaUrls, overrides = {} }: RoomsModuleDeps) {
    const store = overrides.store ?? new RoomRepository();
    const service = new RoomsService(store, overrides.now, mediaUrls);
    this.photos = async (ndid, hid) =>
      (await store.list({ ndid, hid })).map((doc) => {
        const room = RoomMapper.toView(doc);
        return {
          id: room.id,
          name: room.name,
          type: room.typeName ?? STANDARD_TYPES[room.slot] ?? room.slot,
          photos: room.photos.map((p) => (mediaUrls ? mediaUrls.toPublic(p) : p)),
        };
      });
    this.views = async (ndid, hid) =>
      (await store.list({ ndid, hid })).map((doc) => {
        const room = RoomMapper.toView(doc);
        return { ...room, photos: room.photos.map((p) => (mediaUrls ? mediaUrls.toPublic(p) : p)) };
      });
    this.router = new RoomsRoutes(new RoomsController(service), auth).router;
  }
}
