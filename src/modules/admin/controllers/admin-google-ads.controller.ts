import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type {
  GoogleAnalyticsListQuery,
  GoogleAnalyticsPropertyParams,
  GoogleAnalyticsReportQuery,
  GoogleAdsAccountsQuery,
  GoogleAdsBudgetBody,
  GoogleAdsCreateCampaignBody,
  GoogleAdsLinkBody,
  GoogleAdsPerformanceQuery,
  GoogleAdsStatusBody,
} from "../dtos/admin-google-ads.dto.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type { AdminGoogleAdsService } from "../services/admin-google-ads.service.js";
import { NotFoundError } from "../../../shared/errors/http-errors.js";

type Params = Record<string, string>;

/** /api/v1/admin/google-ads: the admin console's Google Ads screen. */
export class AdminGoogleAdsController extends BaseController {
  constructor(private readonly ads: AdminGoogleAdsService) {
    super();
  }

  async overview(_req: Request, res: Response): Promise<void> {
    this.ok(res, await this.ads.overview());
  }

  async analytics(req: Request, res: Response): Promise<void> {
    const query = req.validated?.query as GoogleAnalyticsListQuery;
    this.ok(res, await this.ads.analytics(AdminAuthenticateMiddleware.of(req), query));
  }

  async analyticsReports(req: Request, res: Response): Promise<void> {
    const { ndid, hid } = req.validated?.params as GoogleAnalyticsPropertyParams;
    const range = req.validated?.query as GoogleAnalyticsReportQuery;
    this.ok(res, await this.ads.analyticsReports(AdminAuthenticateMiddleware.of(req), ndid, hid, range));
  }

  async accounts(req: Request, res: Response): Promise<void> {
    // the console reads the page from `data` (items, page, limit, total, hasMore)
    this.ok(res, await this.ads.accounts(req.validated?.query as GoogleAdsAccountsQuery));
  }

  async account(req: Request, res: Response): Promise<void> {
    const row = await this.ads.account(AdminAuthenticateMiddleware.of(req), this.p(req).customerId!);
    if (!row)
      throw new NotFoundError("No connected Google sign-in reaches this account.", {
        code: "GOOGLE_ADS_ACCOUNT_NOT_FOUND",
      });
    this.ok(res, row);
  }

  async startAgency(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.ads.startAgency(AdminAuthenticateMiddleware.of(req), req.ip));
  }

  async refreshConnection(req: Request, res: Response): Promise<void> {
    this.ok(
      res,
      await this.ads.refreshConnection(AdminAuthenticateMiddleware.of(req), this.p(req).connectionId!, req.ip),
    );
  }

  async disconnect(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.ads.disconnect(AdminAuthenticateMiddleware.of(req), this.p(req).connectionId!, req.ip));
  }

  async importLegacy(req: Request, res: Response): Promise<void> {
    this.ok(
      res,
      await this.ads.importLegacy(AdminAuthenticateMiddleware.of(req), this.p(req).googleAccountId!, req.ip),
    );
  }

  async turnOffLegacy(req: Request, res: Response): Promise<void> {
    const p = this.p(req);
    this.ok(
      res,
      await this.ads.turnOffLegacy(AdminAuthenticateMiddleware.of(req), p.googleAccountId!, p.ndid!, req.ip),
    );
  }

  async link(req: Request, res: Response): Promise<void> {
    this.ok(
      res,
      await this.ads.link(
        AdminAuthenticateMiddleware.of(req),
        this.p(req).customerId!,
        req.body as GoogleAdsLinkBody,
        req.ip,
      ),
    );
  }

  async unlink(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.ads.unlink(AdminAuthenticateMiddleware.of(req), this.p(req).customerId!, req.ip));
  }

  async sync(req: Request, res: Response): Promise<void> {
    const { days } = req.body as { days?: number };
    const out = await this.ads.sync(AdminAuthenticateMiddleware.of(req), this.p(req).customerId!, days, req.ip);
    res.status(202).json({ success: true, data: out });
  }

  async run(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.ads.run(this.p(req).runId!));
  }

  async performance(req: Request, res: Response): Promise<void> {
    const q = req.validated?.query as GoogleAdsPerformanceQuery;
    this.ok(
      res,
      await this.ads.performance(
        AdminAuthenticateMiddleware.of(req),
        this.p(req).customerId!,
        q.startDate,
        q.endDate,
        q,
      ),
    );
  }

  async adGroups(req: Request, res: Response): Promise<void> {
    const q = req.validated?.query as GoogleAdsPerformanceQuery;
    const p = this.p(req);
    this.ok(
      res,
      await this.ads.adGroups(
        AdminAuthenticateMiddleware.of(req),
        p.customerId!,
        p.campaignId!,
        q.startDate,
        q.endDate,
        q,
      ),
    );
  }

  async access(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.ads.access(AdminAuthenticateMiddleware.of(req), this.p(req).customerId!));
  }

  async setStatus(req: Request, res: Response): Promise<void> {
    const b = req.body as GoogleAdsStatusBody;
    this.ok(
      res,
      await this.ads.setStatus(
        AdminAuthenticateMiddleware.of(req),
        this.p(req).customerId!,
        b.level,
        b.ids,
        b.status,
        req.ip,
      ),
    );
  }

  async setBudget(req: Request, res: Response): Promise<void> {
    const b = req.body as GoogleAdsBudgetBody;
    this.ok(
      res,
      await this.ads.setBudget(
        AdminAuthenticateMiddleware.of(req),
        this.p(req).customerId!,
        b.campaignId,
        b.dailyBudget,
        req.ip,
      ),
    );
  }

  async locations(req: Request, res: Response): Promise<void> {
    const { q } = req.validated?.query as { q: string };
    this.ok(res, await this.ads.locations(AdminAuthenticateMiddleware.of(req), this.p(req).customerId!, q));
  }

  async createCampaign(req: Request, res: Response): Promise<void> {
    const b = req.body as GoogleAdsCreateCampaignBody;
    this.ok(
      res,
      await this.ads.createCampaign(
        AdminAuthenticateMiddleware.of(req),
        this.p(req).customerId!,
        b.campaign,
        b.validateOnly,
        req.ip,
      ),
    );
  }

  async changes(req: Request, res: Response): Promise<void> {
    const { limit } = req.validated?.query as { limit: number };
    this.ok(res, await this.ads.changes(AdminAuthenticateMiddleware.of(req), this.p(req).customerId!, limit));
  }

  async leadForms(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.ads.leadForms(AdminAuthenticateMiddleware.of(req), this.p(req).customerId!));
  }

  async connectLeadForm(req: Request, res: Response): Promise<void> {
    const p = this.p(req);
    this.ok(
      res,
      await this.ads.connectLeadForm(AdminAuthenticateMiddleware.of(req), p.customerId!, p.assetId!, req.ip),
    );
  }

  async oldCopies(_req: Request, res: Response): Promise<void> {
    this.ok(res, await this.ads.oldCopies());
  }

  async removeOldCopy(req: Request, res: Response): Promise<void> {
    const p = this.p(req);
    this.ok(res, await this.ads.removeOldCopy(AdminAuthenticateMiddleware.of(req), p.ndid!, p.customerId!, req.ip));
  }

  private p(req: Request): Params {
    return (req.validated?.params ?? {}) as Params;
  }
}
