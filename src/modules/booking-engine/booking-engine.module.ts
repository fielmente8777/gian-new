import { Router } from "express";

import type { Mailer } from "../../integrations/mail/mailer.js";
import type { Logger } from "../../shared/logger/logger.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { EngineSettingsController } from "./controllers/engine-settings.controller.js";
import { EngineController } from "./controllers/engine.controller.js";
import { EngineSettingsRepository, type EngineSettingsStore } from "./repositories/engine-settings.repository.js";
import { EngineSettingsRoutes } from "./routes/engine-settings.routes.js";
import { EngineSettingsService } from "./services/engine-settings.service.js";
import { BookingRepository, type BookingStore } from "./repositories/booking.repository.js";
import { EngineStoreRepository, type EngineStore } from "./repositories/engine-store.repository.js";
import { HotelRepository, type HotelStore } from "./repositories/hotel.repository.js";
import { EngineRoutes } from "./routes/engine.routes.js";
import { BookingService } from "./services/booking.service.js";
import { EngineNotifier } from "./services/engine-notifier.js";
import { GuestService } from "./services/guest.service.js";
import { HotelCatalogService, type RoomDisplay } from "./services/hotel-catalog.service.js";
import { RazorpayHotelPayments, type HotelPayments } from "./services/hotel-payments.js";
import { StayService } from "./services/stay.service.js";

export interface BookingEngineModuleDeps {
  logger: Logger;
  mailer: Mailer;
  /** the dashboard's view of the room types (rooms module) */
  roomDisplays: (ndid: string, hid: string) => Promise<RoomDisplay[]>;
  /** S3 photo links → CloudFront */
  publicUrl: (link: string) => string;
  /** hotel sign-in for the settings routes; without it only the public API is mounted (tests) */
  auth?: AuthenticateMiddleware;
  overrides?: {
    hotels?: HotelStore;
    bookings?: BookingStore;
    store?: EngineStore;
    settings?: EngineSettingsStore;
    payments?: HotelPayments;
    now?: () => Date;
  };
}

/**
 * The public booking API for the new booking engine (bookingengine repo). Phase 1 runs on
 * nexon's data, so hotels go live with the settings they already have: BookingEngineData,
 * Rooms (prices, inventoryStatus), Bookings (written in nexon's shape). See README.md.
 */
export class BookingEngineModule implements AppModule {
  readonly name = "booking-engine";
  readonly router: Router;
  private readonly store: EngineStore;
  private readonly settingsStore: EngineSettingsStore;
  /** the booking engine settings, for the admin console (staff change the same settings) */
  readonly settings: EngineSettingsService;

  constructor({ logger, mailer, roomDisplays, publicUrl, auth, overrides = {} }: BookingEngineModuleDeps) {
    const now = overrides.now ?? (() => new Date());
    this.settingsStore = overrides.settings ?? new EngineSettingsRepository();
    const hotels = overrides.hotels ?? new HotelRepository(this.settingsStore);
    const bookingStore = overrides.bookings ?? new BookingRepository();
    this.store = overrides.store ?? new EngineStoreRepository();
    const notifier = new EngineNotifier(mailer, logger);
    const catalog = new HotelCatalogService({ hotels, roomDisplays, publicUrl, now });
    const stays = new StayService(catalog, this.store, now);
    const bookings = new BookingService({
      catalog,
      stays,
      bookings: bookingStore,
      hotels,
      payments: overrides.payments ?? new RazorpayHotelPayments(),
      notifier,
      now,
      onError: (err, context) => logger.error({ err, context }, "booking engine"),
    });
    const guests = new GuestService({ catalog, bookings, bookingStore, store: this.store, notifier, now });
    this.settings = new EngineSettingsService({ hotels, store: this.settingsStore, now });
    this.router = Router();
    this.router.use(new EngineRoutes(new EngineController(catalog, stays, bookings, guests)).router);
    if (auth) this.router.use(new EngineSettingsRoutes(new EngineSettingsController(this.settings), auth).router);
  }

  async init(): Promise<void> {
    if (this.store instanceof EngineStoreRepository) await this.store.ensureIndexes();
    if (this.settingsStore instanceof EngineSettingsRepository) await this.settingsStore.ensureIndexes();
  }
}
