import type { Request, Response } from "express";

import { ForbiddenError } from "../../../shared/errors/http-errors.js";
import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { EngineSettingsService } from "../services/engine-settings.service.js";
import type { EngineSettingsPatch } from "../types/engine-settings.types.js";

/** /api/v1/booking-engine/settings: the hotel dashboard's booking engine settings. HTTP only. */
export class EngineSettingsController extends BaseController {
  constructor(private readonly settings: EngineSettingsService) {
    super();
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
    // a staff member who switched into the account is logged as staff
    const actor = ctx.actor
      ? { kind: "staff" as const, id: ctx.actor.sub, email: ctx.actor.email }
      : { kind: "hotel" as const, id: ctx.userId, email: ctx.email };
    const { settings } = await this.settings.update(ctx.ndid, hid, patch, actor, "hotel");
    this.ok(res, settings);
  }
}
