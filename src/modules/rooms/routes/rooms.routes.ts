import { z } from "zod";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { RoomsController } from "../controllers/rooms.controller.js";
import {
  catalogSchema,
  CreateRoomDto,
  HidQueryDto,
  RoomParamsDto,
  roomSchema,
  UpdateRoomDto,
} from "../dtos/rooms.dto.js";

const ACCESS = { 403: "PROPERTY_ACCESS_DENIED | PERMISSION_DENIED" };

/** /api/v1/rooms/* */
export class RoomsRoutes extends BaseRoutes {
  constructor(c: RoomsController, auth: AuthenticateMiddleware) {
    super("/rooms", { tag: "Rooms" });
    const signedIn = auth.require();

    this.get(
      "/catalog",
      {
        summary: "The amenities a room can have, grouped, and the room-type limit",
        description: "The amenity keys are the ones the booking engine reads. Same for every hotel.",
        response: { schema: catalogSchema },
      },
      signedIn,
      c.catalog,
    );
    this.get(
      "/",
      {
        summary: "The room types of a property",
        description:
          "In the order the booking engine lists them. Phase 1 reads nexon's Rooms, so this is exactly what " +
          "the live engine shows.",
        query: HidQueryDto,
        response: { schema: z.array(roomSchema) },
        errors: ACCESS,
      },
      signedIn,
      c.list,
    );
    this.get(
      "/:id",
      { summary: "One room type", query: HidQueryDto, params: RoomParamsDto, response: { schema: roomSchema }, errors: { ...ACCESS, 404: "ROOM_NOT_FOUND" } },
      signedIn,
      c.get,
    );
    this.post(
      "/",
      {
        summary: "Add a room type",
        description:
          "Any name. It takes the first free hidden slot (the live engine needs one; at most 12 room types per " +
          "property until the new engine). Shows on the live engine at once. Owner, or Booking engine access.",
        body: CreateRoomDto,
        response: { schema: roomSchema },
        errors: { ...ACCESS, 400: "VALIDATION_ERROR", 409: "ROOM_TYPE_LIMIT | ROOM_SLOT_TAKEN" },
      },
      signedIn,
      c.create,
    );
    this.patch(
      "/:id",
      {
        summary: "Change a room type",
        description:
          "Only the fields sent change; every other stored field is kept. Room numbers follow the number of rooms " +
          "(existing ones kept). Photos are the full new list, in order. Owner, or Booking engine access.",
        params: RoomParamsDto,
        body: UpdateRoomDto,
        response: { schema: roomSchema },
        errors: { ...ACCESS, 404: "ROOM_NOT_FOUND" },
      },
      signedIn,
      c.update,
    );
    this.delete(
      "/:id",
      {
        summary: "Delete a room type",
        description: "Refused while guests are booked into it (checking out today or later). Answers the deleted room.",
        query: HidQueryDto,
        params: RoomParamsDto,
        response: { schema: roomSchema },
        errors: { ...ACCESS, 404: "ROOM_NOT_FOUND", 409: "ROOM_HAS_BOOKINGS" },
      },
      signedIn,
      c.remove,
    );
  }
}
