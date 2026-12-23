import type { AppModule } from "../../shared/module/app-module.js";
import { HotelLinksRepository } from "./repositories/hotel-links.repository.js";
import { HotelLogosRepository } from "./repositories/hotel-logos.repository.js";
import { ProfileRepository } from "./repositories/profile.repository.js";
import type { HotelLinksPort, HotelLogosPort, ProfilesPort } from "./types/profiles.types.js";

/**
 * Client profiles (Zucks_profile): the hotel group and its properties, plus the client's
 * website and booking-engine links (Zucks_hotellinks) and each property's logo (website footer). The admin console and the hotel
 * dashboard's start-up call (session module) read through these ports.
 */
export class ProfilesModule implements AppModule {
  readonly name = "profiles";
  readonly port: ProfilesPort = new ProfileRepository();
  readonly links: HotelLinksPort = new HotelLinksRepository();
  readonly logos: HotelLogosPort = new HotelLogosRepository();
}
