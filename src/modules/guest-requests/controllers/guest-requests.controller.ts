import type { Request, Response } from "express";

import { ForbiddenError } from "../../../shared/errors/http-errors.js";
import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { GuestLogin, GuestRequestsService, NewEmergency, NewFeedback, NewRequest } from "../services/guest-requests.service.js";
import type { GrmSetupChanges, GrmSetupService } from "../services/grm-setup.service.js";
import type { RequestStatus } from "../types/guest-requests.types.js";

/** team permission keys for GRM (team-access "Guest requests (GRM)" grants both) */
const GRM_KEYS = ["guestRequestManagement", "grm"];

/** the header the guest site sends its pass in */
export const GUEST_PASS_HEADER = "x-guest-pass";

/**
 * GRM over HTTP: the guest site (public, guest pass) and the dashboard (hotel sign-in and
 * GRM access to the property). HTTP only.
 */
export class GuestRequestsController extends BaseController {
  constructor(
    private readonly grm: GuestRequestsService,
    private readonly setup: GrmSetupService,
  ) {
    super();
  }

  /**
   * Staff need GRM access to the property. The account owner always has it on their own
   * properties: many owners' accounts were made before the GRM key existed, and the dashboard
   * shows them GRM. A team member needs the key for that property.
   */
  private static staff(req: Request, hid: string): AuthContext {
    const ctx = AuthContext.of(req);
    if (!ctx.canOpenProperty(hid)) throw new ForbiddenError("You don't have access to this property", { code: "PROPERTY_ACCESS_DENIED" });
    if (!ctx.isAdmin && !GRM_KEYS.some((key) => ctx.can(key, hid))) {
      throw new ForbiddenError("Missing permission: guestRequestManagement", { code: "PERMISSION_DENIED" });
    }
    return ctx;
  }

  /** the guest within their stay (GUEST_STAY_ENDED once it is over) */
  private async guest(req: Request) {
    return (await this.grm.guest(req.get(GUEST_PASS_HEADER))).claims;
  }

  // ---------- guest site ----------

  async login(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.grm.login(req.body as GuestLogin));
  }

  async me(req: Request, res: Response): Promise<void> {
    const { claims: g, stay, renewed } = await this.grm.guest(req.get(GUEST_PASS_HEADER));
    // `pass`: a new pass when the stay was extended past the old one (the site saves it), else null
    this.ok(res, { name: g.name, phone: g.phone, room: g.room, roomType: g.roomType, bookingId: g.bookingId, expiresAt: new Date(g.expiresAt).toISOString(), stay, pass: renewed?.pass ?? null });
  }

  async createRequest(req: Request, res: Response): Promise<void> {
    this.created(res, await this.grm.createRequest(await this.guest(req), req.body as NewRequest));
  }

  async myRequests(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.grm.myRequests(await this.guest(req)));
  }

  async emergency(req: Request, res: Response): Promise<void> {
    this.created(res, await this.grm.emergency(await this.guest(req), req.body as NewEmergency));
  }

  /** what this hotel's site offers the logged-in guest */
  async guestServices(req: Request, res: Response): Promise<void> {
    const g = await this.guest(req);
    this.ok(res, await this.setup.forGuest(g.ndid, g.hid));
  }

  async feedback(req: Request, res: Response): Promise<void> {
    const doc = await this.grm.feedback(req.get(GUEST_PASS_HEADER), req.body as NewFeedback);
    this.created(res, { rating: doc.rating, bookingId: doc.bookingId });
  }

  // ---------- dashboard ----------

  async list(req: Request, res: Response): Promise<void> {
    const { hid, ...query } = req.validated?.query as { hid: string; status?: RequestStatus; page: number; limit: number };
    const ctx = GuestRequestsController.staff(req, hid);
    const { items, ...page } = await this.grm.list(ctx.ndid, hid, query);
    this.ok(res, items, page);
  }

  async setStatus(req: Request, res: Response): Promise<void> {
    const { requestId } = req.validated?.params as { requestId: string };
    const { hid, status } = req.body as { hid: string; status: RequestStatus };
    const ctx = GuestRequestsController.staff(req, hid);
    this.ok(res, await this.grm.setStatus(ctx.ndid, hid, requestId, status));
  }

  async emergencies(req: Request, res: Response): Promise<void> {
    const { hid, limit } = req.validated?.query as { hid: string; limit: number };
    const ctx = GuestRequestsController.staff(req, hid);
    this.ok(res, await this.grm.emergencies(ctx.ndid, hid, limit));
  }

  async feedbackList(req: Request, res: Response): Promise<void> {
    const { hid, page, limit } = req.validated?.query as { hid: string; page: number; limit: number };
    const ctx = GuestRequestsController.staff(req, hid);
    const { items, ...meta } = await this.grm.feedbackList(ctx.ndid, hid, { page, limit });
    this.ok(res, items, meta);
  }

  async setupView(req: Request, res: Response): Promise<void> {
    const { hid } = req.validated?.query as { hid: string };
    const ctx = GuestRequestsController.staff(req, hid);
    this.ok(res, await this.setup.view(ctx.ndid, hid));
  }

  async saveSetup(req: Request, res: Response): Promise<void> {
    const { hid, ...changes } = req.body as { hid: string } & GrmSetupChanges;
    const ctx = GuestRequestsController.staff(req, hid);
    this.ok(res, await this.setup.save(ctx.ndid, hid, changes, ctx.email || ctx.userId));
  }
}
