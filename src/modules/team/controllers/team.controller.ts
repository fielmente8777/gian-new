import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { ActivityListQuery, AddMembersBody, ReportActivityBody, WelcomeEmailBody } from "../dtos/team.dto.js";
import type { TeamDashboardService } from "../services/team-dashboard.service.js";

/** /api/v1/team: the hotel dashboard's calls. Every call is scoped to the signed-in client. */
export class TeamController extends BaseController {
  constructor(private readonly team: TeamDashboardService) {
    super();
  }

  async welcomeEmail(req: Request, res: Response): Promise<void> {
    const { email, resend } = req.body as WelcomeEmailBody;
    this.ok(res, { outcome: await this.team.requestWelcome(req.auth!, email, resend) });
  }

  async report(req: Request, res: Response): Promise<void> {
    const { events } = req.body as ReportActivityBody;
    this.ok(res, { recorded: await this.team.report(req.auth!, events, req.ip) });
  }

  async activity(req: Request, res: Response): Promise<void> {
    const { limit, before, member } = req.validated?.query as ActivityListQuery;
    const page = await this.team.list(req.auth!, limit, before, member);
    // the ndid and the IP stay on the server
    this.ok(res, { ...page, items: page.items.map(({ ndid: _n, ip: _ip, ...line }) => line) });
  }

  async addOptions(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.team.addOptions(req.auth!));
  }

  async addMembers(req: Request, res: Response): Promise<void> {
    const { rows, sendWelcome, checkOnly } = req.body as AddMembersBody;
    this.ok(res, await this.team.addMembers(req.auth!, rows, { sendWelcome, checkOnly }, req.ip));
  }
}
