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
  static notStaying(checkIn: string) {
    return new GuestRequestsError(403, "NOT_STAYING", `Your stay starts on ${checkIn}. You can log in from your check-in day, or once the front desk checks you in.`);
  }
  static stayEnded() {
    return new GuestRequestsError(403, "STAY_ENDED", "This stay has ended. Thank you for staying with us!");
  }
  static noStayInRoom() {
    return new GuestRequestsError(404, "NO_STAY_IN_ROOM", "There is no stay in this room right now. Please use your booking id, or ask the front desk.");
  }
  static notOnBooking() {
    return new GuestRequestsError(403, "GUEST_NOT_ON_BOOKING", "This phone number isn't on the booking for this room. Please use the number you booked with, or your booking id.");
  }
  static signedOut() {
    return new GuestRequestsError(401, "GUEST_SIGNED_OUT", "Please log in again with your room number.");
  }
  /** the stay is over (check-out time passed, checked out, or cancelled): the site asks for feedback */
  static stayOver() {
    return new GuestRequestsError(401, "GUEST_STAY_ENDED", "Your stay has ended. Thank you for staying with us!");
  }
  static noBookingForFeedback() {
    return new GuestRequestsError(422, "NO_BOOKING", "Feedback is for a stay: please log in with your booking.");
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
