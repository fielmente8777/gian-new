import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { AdjustWalletBody, WalletClientParams } from "../dtos/admin-whatsapp-wallet.dto.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type { AdminWhatsappWalletService } from "../services/admin-whatsapp-wallet.service.js";
import type { WalletChannel } from "../types/whatsapp-wallet.types.js";

/**
 * WhatsApp balances. The same controller serves the admin console and the hotel dashboard
 * (staff switched into a client); `via` says which, for the record.
 */
export class AdminWhatsappWalletController extends BaseController {
  constructor(
    private readonly wallets: AdminWhatsappWalletService,
    private readonly via: WalletChannel,
  ) {
    super();
  }

  async list(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.wallets.list(AdminAuthenticateMiddleware.of(req)));
  }

  async client(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as WalletClientParams;
    this.ok(res, await this.wallets.client(AdminAuthenticateMiddleware.of(req), ndid));
  }

  async adjust(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as WalletClientParams;
    const body = req.body as AdjustWalletBody;
    this.ok(res, await this.wallets.adjust(AdminAuthenticateMiddleware.of(req), ndid, body, this.via, req.ip));
  }
}
