import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { FrontDeskController } from "../controllers/front-desk.controller.js";
import {
  AddBlockDto,
  blockSchema,
  bookingSchema,
  BookingParamsDto,
  FrontDeskQueryDto,
  frontDeskSchema,
  MoveBlockDto,
  MoveStayDto,
  RemoveBlockDto,
} from "../dtos/front-desk.dto.js";

const WRITE_ERRORS = { 403: "PROPERTY_ACCESS_DENIED | PERMISSION_DENIED", 404: "ROOM_NOT_FOUND | BLOCK_NOT_FOUND", 409: "ROOM_NOT_FREE" };

/** /api/v1/front-desk/* */
export class FrontDeskRoutes extends BaseRoutes {
  constructor(c: FrontDeskController, auth: AuthenticateMiddleware) {
    super("/front-desk", { tag: "Front desk" });
    const signedIn = auth.require();

    this.get(
      "/",
      {
        summary: "The room calendar: room types with their rooms and blocks, and the stays",
        description: "Stays that check out on or after `from` (cancelled ones included; the dashboard hides them). Replaces nexon /room/<token>/<hid> + /booking/bookings for the front desk.",
        query: FrontDeskQueryDto,
        response: { schema: frontDeskSchema },
        errors: { 403: "PROPERTY_ACCESS_DENIED" },
      },
      signedIn,
      c.view,
    );
    this.post(
      "/blocks",
      {
        summary: "Block a room (out of order) for some nights",
        description: "first … last, both included. Refused when the room is booked or blocked then. Takes one room off the stock of those days, as nexon does. Replaces nexon /frontdesk/add-maintenance.",
        body: AddBlockDto,
        response: { schema: blockSchema },
        errors: WRITE_ERRORS,
      },
      signedIn,
      c.addBlock,
    );
    this.patch(
      "/blocks",
      {
        summary: "Move a block to another room and/or nights (same length)",
        description: "Replaces nexon /frontdesk/update-maintenance.",
        body: MoveBlockDto,
        response: { schema: blockSchema },
        errors: WRITE_ERRORS,
      },
      signedIn,
      c.moveBlock,
    );
    this.delete(
      "/blocks",
      {
        summary: "Remove a block",
        description: "The block exactly as listed. Gives the room back to the stock of those days. Replaces nexon /frontdesk/delete-maintenance.",
        body: RemoveBlockDto,
        errors: WRITE_ERRORS,
      },
      signedIn,
      c.removeBlock,
    );
    this.post(
      "/bookings/:bookingId/room",
      {
        summary: "Move a stay to another room (same nights), or give it its first room",
        description:
          "Refused when the room is not free for the whole stay. The price does not change. Changing the nights stays on nexon /frontdesk/update-booking for now (it re-prices the booking).",
        params: BookingParamsDto,
        body: MoveStayDto,
        response: { schema: bookingSchema },
        errors: { ...WRITE_ERRORS, 404: "BOOKING_NOT_FOUND | ROOM_NOT_FOUND", 409: "ROOM_NOT_FREE | BOOKING_NOT_MOVABLE | BOOKING_ROOM_CHANGED" },
      },
      signedIn,
      c.moveStay,
    );
  }
}
