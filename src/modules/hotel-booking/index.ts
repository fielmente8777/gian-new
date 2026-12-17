// Public API of the hotel-booking (AI booking agent) module. Other modules import from here only.
export { HotelBookingModule, type HotelBookingModuleDeps } from "./hotel-booking.module.js";
export { hotelBookingConfig, type HotelBookingConfig } from "./config/hotel-booking.config.js";
export type { BookingProvider, ProviderCapabilities } from "./types/booking-provider.types.js";
