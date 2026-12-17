import type { RequestHandler } from "express";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { GuestRequestsController } from "../controllers/guest-requests.controller.js";
import {
  EmergenciesQueryDto,
  FeedbackDto,
  FeedbackQueryDto,
  GuestLoginDto,
  NewEmergencyDto,
  NewGuestRequestDto,
  RequestIdParamsDto,
  SetStatusDto,
  SetupChangesDto,
  SetupQueryDto,
  StaffRequestsQueryDto,
} from "../dtos/guest-requests.dto.js";

const PASS = [{ name: "X-Guest-Pass", description: "the `pass` from POST /public/grm/login", required: true }];
const SIGNED_OUT = { 401: "GUEST_SIGNED_OUT | GUEST_STAY_ENDED" };
const STAFF = { 403: "PROPERTY_ACCESS_DENIED | PERMISSION_DENIED" };

/**
 * GRM (guest request management), replacing HMSBackend:
 *  - /public/grm/*: the guest site opened from the room QR (open CORS, guest pass)
 *  - /grm/*: the hotel dashboard's request and emergency lists (hotel sign-in)
 */
export class GuestRequestsRoutes extends BaseRoutes {
  constructor(c: GuestRequestsController, auth: AuthenticateMiddleware, loginLimit: RequestHandler, guestLimit: RequestHandler) {
    super("/", { tag: "Guest requests (GRM)" });
    // signed in; the controller checks GRM access to the property (owners always have it)
    const staff = auth.require();

    // ---- guest site ----
    this.post(
      "/public/grm/login",
      {
        summary: "Guest login for a stay: the booking id, or the room number with the booking's phone",
        description:
          "Replaces HMSBackend /api/reservationid. Tied to a booking of this property: with the booking id, or with the room number of a stay in that room now " +
          "and the phone number on that booking. Open from the check-in day (or once the hotel checks the guest in) until the hotel's check-out time " +
          "(booking engine settings, 11:00 if not set) on the check-out day, India time. Gives a `pass` to send as X-Guest-Pass and `stay.endsAt`. " +
          "Every guest call reads the booking again, so an extended stay goes on and a checked-out guest is signed out (GUEST_STAY_ENDED).",
        body: GuestLoginDto,
        errors: {
          403: "NOT_STAYING | STAY_ENDED | GUEST_NOT_ON_BOOKING",
          404: "PROPERTY_NOT_FOUND | ROOM_NOT_FOUND | BOOKING_NOT_FOUND | NO_STAY_IN_ROOM",
        },
      },
      loginLimit,
      c.login,
    );
    this.get("/public/grm/me", { summary: "The logged-in guest and their stay (`stay.endsAt`: when the site signs them out)", headers: PASS, errors: SIGNED_OUT }, guestLimit, c.me);
    this.get(
      "/public/grm/services",
      {
        summary: "What this hotel's guest site offers: the service keys to show, in order, and its Wi-Fi details",
        description: "Set by the hotel in the dashboard (GRM → Configuration). Nothing set: every service. `wifi` is null unless Wi-Fi is offered and filled in.",
        headers: PASS,
        errors: SIGNED_OUT,
      },
      guestLimit,
      c.guestServices,
    );
    this.post(
      "/public/grm/feedback",
      {
        summary: "The guest's feedback on the stay (1-5 and words)",
        description: "During the stay and up to 3 days after check-out, with the same pass. One per booking: sending again replaces it. The hotel sees it on the dashboard.",
        headers: PASS,
        body: FeedbackDto,
        response: { status: 201 },
        errors: { 401: "GUEST_SIGNED_OUT", 422: "NO_BOOKING" },
      },
      guestLimit,
      c.feedback,
    );
    this.post(
      "/public/grm/requests",
      {
        summary: "Ask the hotel for something (towels, food, cleaning…)",
        description: "Replaces HMSBackend POST /api/request. Saved as Pending for the guest's room. At most 20 unfinished requests per guest.",
        headers: PASS,
        body: NewGuestRequestDto,
        response: { status: 201 },
        errors: { ...SIGNED_OUT, 422: "EMPTY_REQUEST", 429: "TOO_MANY_OPEN_REQUESTS" },
      },
      guestLimit,
      c.createRequest,
    );
    this.get(
      "/public/grm/requests",
      { summary: "The guest's own requests at this hotel, newest first (up to 100)", headers: PASS, errors: SIGNED_OUT },
      guestLimit,
      c.myRequests,
    );
    this.post(
      "/public/grm/emergencies",
      {
        summary: "Emergency alert, with the guest's location when shared",
        description: "Replaces HMSBackend /api/emergencylocationshared. Saves a Google Maps link to the location (or the guest's words). One a minute.",
        headers: PASS,
        body: NewEmergencyDto,
        response: { status: 201 },
        errors: { ...SIGNED_OUT, 429: "TOO_SOON" },
      },
      guestLimit,
      c.emergency,
    );

    // ---- dashboard ----
    this.get(
      "/grm/requests",
      {
        summary: "The property's guest requests, newest first",
        description: "Replaces HMSBackend /api/getrequest (which listed every property of the account). `meta` has page, limit and total.",
        query: StaffRequestsQueryDto,
        errors: STAFF,
      },
      staff,
      c.list,
    );
    this.patch(
      "/grm/requests/:requestId",
      {
        summary: "Change a request's status",
        description: "Replaces HMSBackend PUT /api/request (which let anyone change any hotel's request).",
        params: RequestIdParamsDto,
        body: SetStatusDto,
        errors: { ...STAFF, 404: "REQUEST_NOT_FOUND" },
      },
      staff,
      c.setStatus,
    );
    this.get(
      "/grm/emergencies",
      {
        summary: "The property's emergency alerts, newest first",
        description: "Replaces HMSBackend /api/getallemergencyrequest.",
        query: EmergenciesQueryDto,
        errors: STAFF,
      },
      staff,
      c.emergencies,
    );
    this.get(
      "/grm/feedback",
      {
        summary: "Guests' feedback at the end of their stays, newest first",
        description: "`meta` has page, limit, total and the average rating (1-5).",
        query: FeedbackQueryDto,
        errors: STAFF,
      },
      staff,
      c.feedbackList,
    );
     this.get(
      "/grm/setup",
      {
        summary: "The guest site's configuration: every service with its on/off switch, and the Wi-Fi details",
        query: SetupQueryDto,
        errors: STAFF,
      },
      staff,
      c.setupView,
    );
    this.put(
      "/grm/setup",
      {
        summary: "Change which services the guest site offers, and its Wi-Fi details",
        description: "Only the services sent change. Emergency is always on.",
        body: SetupChangesDto,
        errors: STAFF,
      },
      staff,
      c.saveSetup,
    );
  }
}
