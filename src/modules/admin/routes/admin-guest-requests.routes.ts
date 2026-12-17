import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { BaseRoutes } from "../../../shared/http/base-routes.js";
import { REQUEST_STATUSES } from "../../guest-requests/index.js";
import type { AdminGuestRequestsController } from "../controllers/admin-guest-requests.controller.js";
import { ClientPropertyParamsDto } from "../dtos/admin-clients.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

class GrmRequestsQueryDto extends BaseDto {
  static override readonly schema = z.object({
    status: z.enum(REQUEST_STATUSES).optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  });
}

class GrmEmergenciesQueryDto extends BaseDto {
  static override readonly schema = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });
}

class GrmFeedbackQueryDto extends BaseDto {
  static override readonly schema = z.object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  });
}

class GrmRequestParamsDto extends BaseDto {
  static override readonly schema = ClientPropertyParamsDto.schema.extend({ requestId: z.string().trim().min(1).max(64) });
}

class GrmStatusDto extends BaseDto {
  static override readonly schema = z.object({ status: z.enum(REQUEST_STATUSES) }).strict();
}

const NOT_FOUND = { 404: "CLIENT_NOT_FOUND, PROPERTY_NOT_FOUND" };

/**
 * GRM in the admin console: /api/v1/admin/grm (every property using it) and
 * /api/v1/admin/clients/:ndid/grm/:hid/* (one property's requests and emergency alerts).
 */
export class AdminGuestRequestsRoutes extends BaseRoutes {
  constructor(c: AdminGuestRequestsController, auth: AdminAuthenticateMiddleware) {
    super("/admin", { tag: "Admin clients" });
    this.get(
      "/grm",
      {
        summary: "Every property using GRM: requests by status, emergency alerts, last activity",
        description: "Open requests (Pending + In Progress) first. Only the properties the staff member holds.",
      },
      auth.require("clients.view"),
      c.summary,
    );
    this.get(
      "/clients/:ndid/grm/:hid/requests",
      { summary: "A property's guest requests, newest first", params: ClientPropertyParamsDto, query: GrmRequestsQueryDto, errors: NOT_FOUND },
      auth.require("clients.view"),
      c.requests,
    );
    this.get(
      "/clients/:ndid/grm/:hid/emergencies",
      { summary: "A property's emergency alerts, newest first", params: ClientPropertyParamsDto, query: GrmEmergenciesQueryDto, errors: NOT_FOUND },
      auth.require("clients.view"),
      c.emergencies,
    );
    this.get(
      "/clients/:ndid/grm/:hid/feedback",
      { summary: "Guests' feedback at the end of their stays (meta.average: 1-5)", params: ClientPropertyParamsDto, query: GrmFeedbackQueryDto, errors: NOT_FOUND },
      auth.require("clients.view"),
      c.feedback,
    );
    this.patch(
      "/clients/:ndid/grm/:hid/requests/:requestId",
      {
        summary: "Change a guest request's status for the hotel",
        description: "Logged in the activity log.",
        params: GrmRequestParamsDto,
        body: GrmStatusDto,
        errors: { 404: "CLIENT_NOT_FOUND, PROPERTY_NOT_FOUND, REQUEST_NOT_FOUND" },
      },
      auth.require("clients.edit"),
      c.setStatus,
    );
  }
}
