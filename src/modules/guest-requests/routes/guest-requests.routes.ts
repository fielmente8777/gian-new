import type { Request, RequestHandler } from "express";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { GuestRequestsController } from "../controllers/guest-requests.controller.js";
import {
  EmergenciesQueryDto,
  GuestLoginDto,
  NewEmergencyDto,
  NewGuestRequestDto,
  RequestIdParamsDto,
  SetStatusDto,
  StaffRequestsQueryDto,
} from "../dtos/guest-requests.dto.js";

const PASS = [{ name: "X-Guest-Pass", description: "the `pass` from POST /public/grm/login", required: true }];
const SIGNED_OUT = { 401: "GUEST_SIGNED_OUT" };
const STAFF = { 403: "PROPERTY_ACCESS_DENIED | PERMISSION_DENIED" };
/** the team permission for GRM (team-access "Guest requests (GRM)") */
const PERMISSION = "guestRequestManagement";

/**
 * GRM (guest request management), replacing HMSBackend:
 *  - /public/grm/*: the guest site opened from the room QR (open CORS, guest pass)
 *  - /grm/*: the hotel dashboard's request and emergency lists (hotel sign-in)
 */
export class GuestRequestsRoutes extends BaseRoutes {
  constructor(c: GuestRequestsController, auth: AuthenticateMiddleware, loginLimit: RequestHandler, guestLimit: RequestHandler) {
    super("/", { tag: "Guest requests (GRM)" });
    const fromQuery = { hid: (req: Request) => String(req.query.hid ?? "") };
    const fromBody = { hid: (req: Request) => String((req.body as { hid?: unknown })?.hid ?? "") };

    // ---- guest site ----
    this.post(
      "/public/grm/login",
      {
        summary: "Guest login with a room number or booking id",
        description:
          "Replaces HMSBackend /api/reservationid. The room must be one of this property's room numbers (rooms page), or the booking must be " +
          "this property's and checked in today (from the day before check-in to the check-out day). Gives a `pass` to send as X-Guest-Pass: " +
          "a day from a room number, to the end of check-out day from a booking.",
        body: GuestLoginDto,
        errors: { 403: "NOT_STAYING", 404: "PROPERTY_NOT_FOUND | ROOM_NOT_FOUND | BOOKING_NOT_FOUND" },
      },
      loginLimit,
      c.login,
    );
    this.get("/public/grm/me", { summary: "The logged-in guest", headers: PASS, errors: SIGNED_OUT }, guestLimit, c.me);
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
      auth.require(PERMISSION, fromQuery),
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
      auth.require(PERMISSION, fromBody),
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
      auth.require(PERMISSION, fromQuery),
      c.emergencies,
    );
  }
}
