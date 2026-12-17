import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import { MetaNotConfiguredError } from "../errors/integrations.errors.js";
import type { HotelAppParams, OtpLessKeysBody } from "../dtos/integrations.dto.js";
import type { IntegrationsService } from "../services/integrations.service.js";
import type { MetaConnectService } from "../services/meta-connect.service.js";
import type { MetaWebhookService } from "../services/meta-webhook.service.js";

/** /api/v1/integrations/* (the hotel dashboard) and /api/v1/meta/* (Meta's own calls). */
export class IntegrationsController extends BaseController {
  constructor(
    private readonly integrations: IntegrationsService,
    /** null while Meta sign-in runs through gian */
    private readonly metaConnect: MetaConnectService | null,
    /** null until the webhook relay's env is set */
    private readonly metaWebhook: MetaWebhookService | null,
  ) {
    super();
  }

  async status(req: Request, res: Response): Promise<void> {
    const { hid } = (req.validated?.query ?? {}) as { hid?: string };
    this.ok(res, await this.integrations.hotelStatus(AuthContext.of(req), hid));
  }

  async disconnect(req: Request, res: Response): Promise<void> {
    const { app } = req.validated?.params as HotelAppParams;
    const { hid } = req.body as { hid?: string };
    this.ok(res, await this.integrations.hotelDisconnect(AuthContext.of(req), app, hid));
  }

  async connectOtpLess(req: Request, res: Response): Promise<void> {
    const { hid, clientId, clientSecret } = req.body as OtpLessKeysBody;
    this.ok(res, await this.integrations.hotelConnectOtpLess(AuthContext.of(req), { clientId, clientSecret }, hid));
  }

  async metaStart(req: Request, res: Response): Promise<void> {
    const { hid } = req.body as { hid?: string };
    this.ok(res, await this.integrations.hotelMetaStart(AuthContext.of(req), hid));
  }

  /** Meta sends the browser here after its consent page. Always a redirect to the dashboard. */
  async metaCallback(req: Request, res: Response): Promise<void> {
    if (!this.metaConnect) throw new MetaNotConfiguredError();
    const q = req.validated?.query as { code?: string; state?: string; error?: string };
    res.redirect(302, await this.metaConnect.callback(q));
  }

  /** Meta's webhook subscription check: the challenge as plain text. */
  async metaVerify(req: Request, res: Response): Promise<void> {
    if (!this.metaWebhook) throw new MetaNotConfiguredError("Meta's webhook");
    const challenge = this.metaWebhook.verify(req.validated?.query as Record<string, string | undefined>);
    res.status(200).type("text/plain").send(challenge);
  }

  async metaEvent(req: Request, res: Response): Promise<void> {
    if (!this.metaWebhook) throw new MetaNotConfiguredError("Meta's webhook");
    const taken = await this.metaWebhook.relay(req.rawBody, req.get("x-hub-signature-256") ?? undefined);
    res.status(taken ? 200 : 502).type("text/plain").send(taken ? "EVENT_RECEIVED" : "RETRY");
  }
}
