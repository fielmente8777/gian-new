import { AppError } from "../../../shared/errors/app-error.js";

/**
 * Every error the public booking API answers on purpose. The codes are the ones the booking
 * engine switches on (bookingengine src/types/engine.ts, demo server): keep them stable.
 */
export class EngineError extends AppError {
  static propertyNotFound() {
    return new EngineError(404, "PROPERTY_NOT_FOUND", "This property couldn't be found.");
  }
  static invalidSettings(message: string) {
    return new EngineError(422, "INVALID_SETTINGS", message);
  }
  static enquiriesOff() {
    return new EngineError(403, "ENQUIRIES_OFF", "This property isn't taking enquiries online. Please contact the hotel.");
  }
  static bookingsOff() {
    return new EngineError(403, "BOOKINGS_OFF", "Direct bookings are paused for this property.");
  }
  static invalidDates(message: string) {
    return new EngineError(422, "INVALID_DATES", message);
  }
  static invalidGuests() {
    return new EngineError(422, "INVALID_GUESTS", "Check the guests in each room.");
  }
  static unknownRate() {
    return new EngineError(422, "UNKNOWN_RATE", "One of the chosen rooms is no longer offered.");
  }
  static roomsUnavailable(name: string) {
    return new EngineError(409, "ROOMS_UNAVAILABLE", `${name} has no rooms left for these dates.`);
  }
  static roomCount(rooms: number) {
    return new EngineError(422, "ROOM_COUNT", `Choose ${rooms} ${rooms === 1 ? "room" : "rooms"} for your guests.`);
  }
  static guestsDontFit() {
    return new EngineError(422, "GUESTS_DONT_FIT", "The chosen rooms can't hold your guests. Choose a larger room.");
  }
  static invalidQuote() {
    return new EngineError(422, "INVALID_QUOTE", "Please review your booking again.");
  }
  static quoteExpired() {
    return new EngineError(409, "QUOTE_EXPIRED", "Your booking session has expired.");
  }
  static priceChanged() {
    return new EngineError(409, "PRICE_CHANGED", "The price for these dates has changed. Please review it.");
  }
  static invalidGuest() {
    return new EngineError(422, "INVALID_GUEST", "Check the guest's name, email and phone number.");
  }
  static paymentOption() {
    return new EngineError(422, "PAYMENT_OPTION", "This way of paying isn't available for this booking.");
  }
  static paymentUnavailable() {
    return new EngineError(503, "PAYMENT_UNAVAILABLE", "Online payment isn't available right now. Please try again shortly.");
  }
  static bookingNotFound() {
    return new EngineError(404, "BOOKING_NOT_FOUND", "This booking couldn't be found.");
  }
  static invoiceNotFound() {
    return new EngineError(404, "INVOICE_NOT_FOUND", "This booking has no online payment to invoice.");
  }
  static alreadyPaid() {
    return new EngineError(409, "ALREADY_PAID", "This booking is already paid.");
  }
  static cancelled() {
    return new EngineError(409, "CANCELLED", "This booking is already cancelled.");
  }
  static cantCancel() {
    return new EngineError(409, "CANT_CANCEL", "This booking can't be cancelled online. Please contact the hotel.");
  }
  static invalidPhone() {
    return new EngineError(422, "INVALID_PHONE", "Enter a valid mobile number.");
  }
  static noAccount() {
    return new EngineError(
      404,
      "GUEST_NOT_FOUND",
      "We couldn't find a booking with this mobile number. Register first, or use the number you booked with.",
    );
  }
  static invalidDetails() {
    return new EngineError(422, "INVALID_DETAILS", "Check your name, email and phone number.");
  }
  static invalidCode() {
    return new EngineError(401, "INVALID_CODE", "That code isn't right. Check it and try again.");
  }
  static codeExpired() {
    return new EngineError(401, "CODE_EXPIRED", "That code has expired. Request a new one.");
  }
  static otpRequired() {
    return new EngineError(409, "OTP_REQUIRED", "Request a code first.");
  }
  static tooSoon(seconds: number) {
    return new EngineError(429, "TOO_SOON", `Please wait ${seconds} seconds before asking for another code.`);
  }
  static tooManyCodes() {
    return new EngineError(429, "TOO_MANY_CODES", "Too many codes were asked for this number. Try again in an hour.");
  }
  static signedOut() {
    return new EngineError(401, "SIGNED_OUT", "Please log in again.");
  }
  static emailUnavailable() {
    return new EngineError(503, "EMAIL_UNAVAILABLE", "We couldn't send the code right now. Please try again shortly.");
  }

  // ---------- the hotel's booking desk (prices, inventory, packages, bookings, payments) ----------
  static roomTypeNotFound(slot: string) {
    return new EngineError(404, "ROOM_TYPE_NOT_FOUND", `Room type ${slot} isn't set up for this property.`);
  }
  static invalidCalendar(message: string) {
    return new EngineError(422, "INVALID_CALENDAR", message);
  }
  static packageNotFound() {
    return new EngineError(404, "PACKAGE_NOT_FOUND", "This package couldn't be found.");
  }
  static invalidPackage(message: string) {
    return new EngineError(422, "INVALID_PACKAGE", message);
  }
  static gatewayError(message: string) {
    return new EngineError(502, "GATEWAY_ERROR", `Razorpay: ${message}`);
  }
}
