import { AppError } from "../../../shared/errors/app-error.js";

/** Every error the GRM API answers on purpose; the guest site and dashboard switch on the codes. */
export class GuestRequestsError extends AppError {
  static propertyNotFound() {
    return new GuestRequestsError(404, "PROPERTY_NOT_FOUND", "This hotel couldn't be found. Please scan the QR code in your room again.");
  }
  static roomNotFound() {
    return new GuestRequestsError(404, "ROOM_NOT_FOUND", "We couldn't find this room number. Please check it, or ask the front desk.");
  }
  static bookingNotFound() {
    return new GuestRequestsError(404, "BOOKING_NOT_FOUND", "We couldn't find this booking at this hotel. Please check the booking id, or use your room number.");
  }
  static notStaying() {
    return new GuestRequestsError(403, "NOT_STAYING", "This booking isn't checked in today. Please use your room number, or ask the front desk.");
  }
  static signedOut() {
    return new GuestRequestsError(401, "GUEST_SIGNED_OUT", "Please log in again with your room number.");
  }
  static emptyRequest() {
    return new GuestRequestsError(422, "EMPTY_REQUEST", "Choose at least one item or write what you need.");
  }
  static tooManyOpen(limit: number) {
    return new GuestRequestsError(429, "TOO_MANY_OPEN_REQUESTS", `You have ${limit} requests the hotel hasn't finished yet. Please wait for them, or call the front desk.`);
  }
  static tooSoon() {
    return new GuestRequestsError(429, "TOO_SOON", "Your alert was sent a moment ago. The hotel has it; if you need help now, call the front desk.");
  }
  static requestNotFound() {
    return new GuestRequestsError(404, "REQUEST_NOT_FOUND", "This request couldn't be found.");
  }
}
