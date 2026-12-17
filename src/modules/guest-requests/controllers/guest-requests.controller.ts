import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { GuestLogin, GuestRequestsService, NewEmergency, NewRequest } from "../services/guest-requests.service.js";
import type { RequestStatus } from "../types/guest-requests.types.js";

/** the header the guest site sends its pass in */
export const GUEST_PASS_HEADER = "x-guest-pass";

/**
 * GRM over HTTP: the guest site (public, guest pass) and the dashboard (hotel sign-in; the
 * routes check guestRequestManagement for the property before these run). HTTP only.
 */
export class GuestRequestsController extends BaseController {
  constructor(private readonly grm: GuestRequestsService) {
    super();
  }

  private guest(req: Request) {
    return this.grm.guest(req.get(GUEST_PASS_HEADER));
  }

  // ---------- guest site ----------

  async login(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.grm.login(req.body as GuestLogin));
  }

  async me(req: Request, res: Response): Promise<void> {
    const g = this.guest(req);
    this.ok(res, { name: g.name, phone: g.phone, room: g.room, roomType: g.roomType, bookingId: g.bookingId, expiresAt: new Date(g.expiresAt).toISOString() });
  }

  async createRequest(req: Request, res: Response): Promise<void> {
    this.created(res, await this.grm.createRequest(this.guest(req), req.body as NewRequest));
  }

  async myRequests(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.grm.myRequests(this.guest(req)));
  }

  async emergency(req: Request, res: Response): Promise<void> {
    this.created(res, await this.grm.emergency(this.guest(req), req.body as NewEmergency));
  }

  // ---------- dashboard ----------

  async list(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid, ...query } = req.validated?.query as { hid: string; status?: RequestStatus; page: number; limit: number };
    const { items, ...page } = await this.grm.list(ctx.ndid, hid, query);
    this.ok(res, items, page);
  }

  async setStatus(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { requestId } = req.validated?.params as { requestId: string };
    const { hid, status } = req.body as { hid: string; status: RequestStatus };
    this.ok(res, await this.grm.setStatus(ctx.ndid, hid, requestId, status));
  }

  async emergencies(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid, limit } = req.validated?.query as { hid: string; limit: number };
    this.ok(res, await this.grm.emergencies(ctx.ndid, hid, limit));
  }
}
