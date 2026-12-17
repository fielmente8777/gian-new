import { Router } from "express";

import type { Mailer } from "../../integrations/mail/mailer.js";
import type { Logger } from "../../shared/logger/logger.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { BookingDeskController } from "./controllers/booking-desk.controller.js";
import { EngineSettingsController } from "./controllers/engine-settings.controller.js";
import { DeskRepository, type DeskStore } from "./repositories/desk.repository.js";
import { BookingDeskRoutes } from "./routes/booking-desk.routes.js";
import { BookingDeskService } from "./services/booking-desk.service.js";
import { EngineController } from "./controllers/engine.controller.js";
import { EngineSettingsRepository, type EngineSettingsStore } from "./repositories/engine-settings.repository.js";
import { EngineSettingsRoutes } from "./routes/engine-settings.routes.js";
import { EngineSettingsService } from "./services/engine-settings.service.js";
import { EngineListingRepository, type ListingStore } from "./repositories/engine-listing.repository.js";
import { EngineListingService } from "./services/engine-listing.service.js";
import { BookingRepository, type BookingStore } from "./repositories/booking.repository.js";
import { EngineStoreRepository, type EngineStore } from "./repositories/engine-store.repository.js";
import { PaymentRepository, type PaymentStore } from "./repositories/payment.repository.js";
import { HotelRepository, type HotelStore } from "./repositories/hotel.repository.js";
import { EngineRoutes } from "./routes/engine.routes.js";
import { CurrencyRoutes } from "./routes/currency.routes.js";
import { CurrencyController } from "./controllers/currency.controller.js";
import { CurrencyRatesService, type RateSource } from "./services/currency-rates.service.js";
import { BookingInvoiceService } from "./services/booking-invoice.service.js";
import { BookingService } from "./services/booking.service.js";
import { EngineNotifier } from "./services/engine-notifier.js";
import { GuestService } from "./services/guest.service.js";
import { PaymentKeysService } from "./services/payment-keys.service.js";
import { HotelCatalogService, type RoomDisplay } from "./services/hotel-catalog.service.js";
import { RazorpayHotelPayments, RazorpayLedger, type HotelPayments, type PaymentsLedger } from "./services/hotel-payments.js";
import { StayService } from "./services/stay.service.js";
import { Occupancy } from "./domain/pricing-calculator.js";
import type { BookingEnginePort } from "./types/engine-port.types.js";

export interface BookingEngineModuleDeps {
  logger: Logger;
  mailer: Mailer;
  /** gets the hotel's copy of booking emails when the hotel has no working address (support@eazotel.com) */
  supportEmail?: string;
  /** the dashboard's view of the room types (rooms module) */
  roomDisplays: (ndid: string, hid: string) => Promise<RoomDisplay[]>;
  /** S3 photo links → CloudFront */
  publicUrl: (link: string) => string;
  /** hotel sign-in for the settings routes; without it only the public API is mounted (tests) */
  auth?: AuthenticateMiddleware;
  /** Eazotel's own test accounts (holder logs in with an Eazotel address): left out of the hotel search */
  testAccounts?: () => Promise<string[]>;
  overrides?: {
    hotels?: HotelStore;
    bookings?: BookingStore;
    store?: EngineStore;
    settings?: EngineSettingsStore;
    listing?: ListingStore;
    payments?: HotelPayments;
    paymentStore?: PaymentStore;
    desk?: DeskStore;
    ledger?: PaymentsLedger;
    now?: () => Date;
    /** where exchange rates come from (tests: a fake) */
    rates?: RateSource;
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
  private readonly paymentStore: PaymentStore;
  private readonly settingsStore: EngineSettingsStore;
  /** the booking engine settings, for the admin console (staff change the same settings) */
  readonly settings: EngineSettingsService;
  /** who the Eazotel-wide hotel search offers, for the admin console */
  readonly listing: EngineListingService;
  private readonly listingStore: ListingStore;
  /** the booking engine for other modules (the AI booking agent), same services as the public API */
  readonly port: BookingEnginePort;
  /** what a stay costs at today's prices in whole rupees, for the Front desk re-pricing a moved or extended stay */
  readonly stayPrice: (ndid: string, hid: string, checkIn: string, checkOut: string, booked: { slot: string; qty: number }[]) => Promise<{ principal: number; tax: number; total: number }>;

  constructor({ logger, mailer, supportEmail, roomDisplays, publicUrl, auth, testAccounts, overrides = {} }: BookingEngineModuleDeps) {
    const now = overrides.now ?? (() => new Date());
    this.settingsStore = overrides.settings ?? new EngineSettingsRepository();
    const hotels = overrides.hotels ?? new HotelRepository(this.settingsStore);
    const bookingStore = overrides.bookings ?? new BookingRepository();
    this.store = overrides.store ?? new EngineStoreRepository();
    this.paymentStore = overrides.paymentStore ?? new PaymentRepository();
    const onError = (err: unknown, context: string) => logger.error({ err, context }, "booking engine");
    const invoices = new BookingInvoiceService({ store: this.paymentStore, now, onError });
    const notifier = new EngineNotifier(mailer, logger, supportEmail);
    this.listingStore = overrides.listing ?? new EngineListingRepository();
    this.listing = new EngineListingService({ store: this.listingStore, hotels, testAccounts: testAccounts ?? (async () => []), now });
    const catalog = new HotelCatalogService({ hotels, roomDisplays, publicUrl, now, listed: () => this.listing.rule() });
    const stays = new StayService(catalog, this.store, now);
    const bookings = new BookingService({
      catalog,
      stays,
      bookings: bookingStore,
      hotels,
      payments: overrides.payments ?? new RazorpayHotelPayments(),
      invoices,
      notifier,
      now,
      onError,
    });
    const guests = new GuestService({ catalog, bookings, invoices, bookingStore, store: this.store, notifier, now });
    this.port = {
      property: async (ndid, hid) => (await catalog.load(ndid, hid)).property,
      availability: (ndid, hid, checkIn, checkOut, rooms) => stays.availability(ndid, hid, checkIn, checkOut, Occupancy.encode(rooms)),
      quote: (ndid, request) => stays.quote(ndid, request),
      createBooking: (ndid, request, idempotencyKey) => bookings.create(ndid, request, idempotencyKey),
      booking: (ndid, ref, accessToken) => bookings.byToken(ndid, ref, accessToken),
      retryPayment: (ndid, ref, accessToken) => bookings.retryPayment(ndid, ref, accessToken),
      invoice: async (ndid, ref, accessToken) => {
        const { filename, pdf } = await bookings.invoice(ndid, ref, accessToken);
        return { filename, pdf };
      },
    };
    this.stayPrice = (ndid, hid, checkIn, checkOut, booked) => stays.stayPrice(ndid, hid, checkIn, checkOut, booked);
    this.settings = new EngineSettingsService({ hotels, store: this.settingsStore, now });
    this.router = Router();
    this.router.use(new EngineRoutes(new EngineController(catalog, stays, bookings, guests)).router);
    this.router.use(new CurrencyRoutes(new CurrencyController(new CurrencyRatesService(overrides.rates, now))).router);
    const keys = new PaymentKeysService({
      hotels,
      settings: this.settings,
      store: this.store,
      notifier,
      audit: (event) => logger.info(event, "payment keys"),
      now,
    });
    if (auth) {
      this.router.use(new EngineSettingsRoutes(new EngineSettingsController(this.settings, keys), auth).router);
      // the hotel's prices, inventory, packages, bookings and payments (replaces nexon's dashboard routes)
      const desk = new BookingDeskService({
        store: overrides.desk ?? new DeskRepository(),
        hotels,
        ledger: overrides.ledger ?? new RazorpayLedger(),
        now,
        audit: (event) => logger.info(event, "booking desk"),
        nextRef: () => bookingStore.nextRef(now()),
      });
      this.router.use(new BookingDeskRoutes(new BookingDeskController(desk), auth).router);
    }
  }

  async init(): Promise<void> {
    if (this.store instanceof EngineStoreRepository) await this.store.ensureIndexes();
    if (this.paymentStore instanceof PaymentRepository) await this.paymentStore.ensureIndexes();
    if (this.settingsStore instanceof EngineSettingsRepository) await this.settingsStore.ensureIndexes();
    if (this.listingStore instanceof EngineListingRepository) await this.listingStore.ensureIndexes();
  }
}
