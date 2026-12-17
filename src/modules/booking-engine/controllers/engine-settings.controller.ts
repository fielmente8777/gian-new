import type { Request, Response } from "express";

import { ForbiddenError } from "../../../shared/errors/http-errors.js";
import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import { EngineError } from "../errors/engine.errors.js";
import type { EngineSettingsService } from "../services/engine-settings.service.js";
import type { KeysPurpose, KeysRequester, PaymentKeysService } from "../services/payment-keys.service.js";
import type { EngineSettingsPatch } from "../types/engine-settings.types.js";

/** /api/v1/booking-engine/settings: the hotel dashboard's booking engine settings. HTTP only. */
export class EngineSettingsController extends BaseController {
  constructor(
    private readonly settings: EngineSettingsService,
    private readonly keys: PaymentKeysService,
  ) {
    super();
  }

  /** a staff member who switched into the account is logged as staff, and gets the code at their own address */
  private static requester(ctx: AuthContext): KeysRequester {
    return ctx.actor
      ? { id: `staff:${ctx.actor.sub}`, email: ctx.actor.email ?? "", actor: { kind: "staff", id: ctx.actor.sub, email: ctx.actor.email } }
      : { id: ctx.userId, email: ctx.email, actor: { kind: "hotel", id: ctx.userId, email: ctx.email } };
  }

  async view(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid } = req.validated?.query as { hid: string };
    if (!ctx.canOpenProperty(hid)) throw new ForbiddenError("You don't have access to this property", { code: "PROPERTY_ACCESS_DENIED" });
    this.ok(res, await this.settings.view(ctx.ndid, hid, "hotel"));
  }

  async update(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid, ...patch } = req.body as EngineSettingsPatch & { hid: string };
    // the Razorpay keys change only on the Payment Gateway page, with an email code
    if (patch.razorpayKeySecret || (patch.razorpayKeyId !== undefined && patch.razorpayKeyId.trim() !== (await this.settings.view(ctx.ndid, hid, "hotel")).razorpayKeyId)) {
      throw EngineError.invalidSettings("Change Razorpay keys on the Payment Gateway page: it asks for a code sent to your email.");
    }
    // a staff member who switched into the account is logged as staff
    const actor = ctx.actor
      ? { kind: "staff" as const, id: ctx.actor.sub, email: ctx.actor.email }
      : { kind: "hotel" as const, id: ctx.userId, email: ctx.email };
    const { settings } = await this.settings.update(ctx.ndid, hid, patch, actor, "hotel");
    this.ok(res, settings);
  }

  async keysCode(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid, purpose } = req.body as { hid: string; purpose: KeysPurpose };
    this.ok(res, await this.keys.sendCode(ctx.ndid, hid, purpose, EngineSettingsController.requester(ctx)));
  }

  async keysReveal(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid, code } = req.body as { hid: string; code: string };
    res.setHeader("Cache-Control", "no-store");
    this.ok(res, await this.keys.reveal(ctx.ndid, hid, code, EngineSettingsController.requester(ctx)));
  }

  async keysChange(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid, ...body } = req.body as { hid: string; code: string; keyId: string; keySecret: string };
    this.ok(res, await this.keys.change(ctx.ndid, hid, body, EngineSettingsController.requester(ctx)));
  }
}
