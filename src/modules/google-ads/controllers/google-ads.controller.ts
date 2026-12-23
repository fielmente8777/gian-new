import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type {
  BreakdownQuery,
  CreateCampaignBody,
  HotelLinkBody,
  InsightsQuery,
  ListQueryValue,
  SetBudgetBody,
  SetStatusBody,
  SummaryQuery,
  SyncBody,
} from "../dtos/google-ads.dto.js";
import type { ConnectService } from "../services/connect.service.js";
import type { HotelGoogleAdsService } from "../services/hotel-google-ads.service.js";
import type { Page } from "../types/google-ads.types.js";

type Params = Record<string, string>;

/** /api/v1/google-ads/*: the hotel dashboard's Google Ads page and Integrations card. */
export class GoogleAdsController extends BaseController {
  constructor(
    private readonly hotel: HotelGoogleAdsService,
    private readonly connect: ConnectService,
  ) {
    super();
  }

  // --- connecting

  async status(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.hotel.status(AuthContext.of(req)));
  }

  async start(req: Request, res: Response): Promise<void> {
    const { hid } = req.body as { hid?: string };
    this.ok(res, await this.hotel.startConnect(AuthContext.of(req), hid));
  }

  /** Google sends the browser here after the consent page (no token: the state says who). */
  async callback(req: Request, res: Response): Promise<void> {
    const query = req.validated?.query as { code?: string; state?: string; error?: string };
    res.redirect(302, await this.connect.callback(query));
  }

  async pickable(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.hotel.pickable(AuthContext.of(req), this.params(req).connectionId!));
  }

  async refresh(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.hotel.refresh(AuthContext.of(req), this.params(req).connectionId!));
  }

  async link(req: Request, res: Response): Promise<void> {
    const body = req.body as HotelLinkBody;
    this.ok(
      res,
      await this.hotel.link(AuthContext.of(req), this.params(req).connectionId!, body.customerIds, body.hid),
    );
  }

  async disconnect(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.hotel.disconnect(AuthContext.of(req), this.params(req).connectionId!));
  }

  async unlink(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.hotel.unlink(AuthContext.of(req), this.params(req).customerId!));
  }

  // --- reading

  async accounts(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.hotel.accounts(AuthContext.of(req)));
  }

  async campaigns(req: Request, res: Response): Promise<void> {
    this.page(res, await this.hotel.campaigns(AuthContext.of(req), this.params(req).accountId!, this.list(req)));
  }

  async adGroups(req: Request, res: Response): Promise<void> {
    this.page(res, await this.hotel.adGroups(AuthContext.of(req), this.params(req).campaignId!, this.list(req)));
  }

  async ads(req: Request, res: Response): Promise<void> {
    this.page(res, await this.hotel.ads(AuthContext.of(req), this.params(req).adGroupId!, this.list(req)));
  }

  async summary(req: Request, res: Response): Promise<void> {
    const q = req.validated?.query as SummaryQuery;
    this.ok(
      res,
      await this.hotel.summary(AuthContext.of(req), q.level, this.params(req).entityId!, q.startDate, q.endDate),
    );
  }

  async devices(req: Request, res: Response): Promise<void> {
    const q = req.validated?.query as SummaryQuery;
    this.ok(
      res,
      await this.hotel.devices(AuthContext.of(req), q.level, this.params(req).entityId!, q.startDate, q.endDate),
    );
  }

  async breakdown(req: Request, res: Response): Promise<void> {
    const q = req.validated?.query as BreakdownQuery;
    this.ok(res, await this.hotel.breakdown(AuthContext.of(req), q.level, q.parentId, q.startDate, q.endDate));
  }

  async insights(req: Request, res: Response): Promise<void> {
    const q = req.validated?.query as InsightsQuery;
    this.ok(
      res,
      await this.hotel.insights(
        AuthContext.of(req),
        q.view,
        q.level,
        this.params(req).entityId!,
        q.startDate,
        q.endDate,
      ),
    );
  }

  // --- syncing

  async sync(req: Request, res: Response): Promise<void> {
    const body = req.body as SyncBody;
    const result = await this.hotel.sync(AuthContext.of(req), body);
    res.status(202).json({ success: true, data: result });
  }

  async syncOnOpen(req: Request, res: Response): Promise<void> {
    const result = await this.hotel.syncOnOpen(AuthContext.of(req));
    res.status(202).json({ success: true, data: result });
  }

  async run(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.hotel.run(AuthContext.of(req), this.params(req).runId!));
  }

  // --- changing Google Ads

  async access(req: Request, res: Response): Promise<void> {
    const { accountId } = req.validated?.query as { accountId: string };
    this.ok(res, await this.hotel.access(AuthContext.of(req), accountId));
  }

  async setStatus(req: Request, res: Response): Promise<void> {
    const b = req.body as SetStatusBody;
    this.ok(res, await this.hotel.setStatus(AuthContext.of(req), b.accountId, b.level, b.ids, b.status));
  }

  async setBudget(req: Request, res: Response): Promise<void> {
    const b = req.body as SetBudgetBody;
    this.ok(res, await this.hotel.setBudget(AuthContext.of(req), b.accountId, b.campaignId, b.dailyBudget));
  }

  async locations(req: Request, res: Response): Promise<void> {
    const { accountId, q } = req.validated?.query as { accountId: string; q: string };
    this.ok(res, await this.hotel.locations(AuthContext.of(req), accountId, q));
  }

  async createCampaign(req: Request, res: Response): Promise<void> {
    const b = req.body as CreateCampaignBody;
    this.ok(res, await this.hotel.createCampaign(AuthContext.of(req), b.accountId, b.campaign, b.validateOnly));
  }

  async changes(req: Request, res: Response): Promise<void> {
    const { accountId, limit } = req.validated?.query as { accountId?: string; limit: number };
    this.ok(res, await this.hotel.changes(AuthContext.of(req), accountId, limit));
  }

  private params(req: Request): Params {
    return (req.validated?.params ?? {}) as Params;
  }

  private list(req: Request): ListQueryValue {
    return req.validated?.query as ListQueryValue;
  }

  /** a page of items: `data` is the list (as the dashboard reads it), `meta` the paging */
  private page<T>(res: Response, page: Page<T>): void {
    this.ok(res, page.items, { page: page.page, limit: page.limit, total: page.total, hasMore: page.hasMore });
  }
}
