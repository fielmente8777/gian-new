import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { AuthContext } from "../../auth/index.js";
import { VIEWER_ROLE } from "../../users/index.js";
import type {
  AddViewersBody,
  CreateViewerBody,
  ResetViewerPasswordBody,
  SetViewerEnabledBody,
  ViewerActivityBody,
  SuggestLoginIdQuery,
  ViewerLoginBody,
  ViewerParams,
} from "../dtos/viewers.dto.js";
import { ViewerManageDeniedError, ViewerSessionEndedError } from "../errors/viewers.errors.js";
import type { ViewerActivity } from "../services/viewer-activity.service.js";
import type { ViewerGateway } from "../services/viewer-gateway.service.js";
import { VIEWER_TOKEN_PARAM } from "../services/viewer-gateway.service.js";
import type { ViewerSessionService } from "../services/viewer-session.service.js";
import type { NewViewerInput, ViewerActor, ViewersPort } from "../types/viewers.types.js";

/**
 * /viewer/login, /viewer/me, the gateway (/viewer/proxy/*), and /viewers/* where the hotel's
 * owner and admins manage the client's view-only logins.
 */
export class ViewersController extends BaseController {
  constructor(
    private readonly accounts: ViewersPort,
    private readonly sessions: ViewerSessionService,
    private readonly gateway: ViewerGateway,
    private readonly activity: ViewerActivity,
  ) {
    super();
  }

  /** The account holder and admins of the hotel (and staff who opened the account), never a team member. */
  static manager(ctx: AuthContext): ViewerActor {
    if (!ctx.isAdmin || ctx.role === VIEWER_ROLE) throw new ViewerManageDeniedError();
    if (ctx.actor) return { kind: "staff", id: ctx.actor.sub, email: ctx.actor.email, name: null };
    return { kind: "member", id: ctx.userId, email: ctx.email, name: null };
  }

  /** The view-only token of a request: the Authorization header, else ?viewer_token= (audio / image links). */
  static tokenOf(req: Request): string | null {
    const header = /^Bearer\s+(\S+)\s*$/i.exec(req.get("authorization") ?? "")?.[1];
    if (header) return header;
    const param = req.query[VIEWER_TOKEN_PARAM];
    return typeof param === "string" && param ? param : null;
  }

  // ---- sign-in ----

  async login(req: Request, res: Response): Promise<void> {
    const { loginId, password } = req.body as ViewerLoginBody;
    this.ok(res, await this.sessions.login(loginId, password, req.ip));
  }

  async me(req: Request, res: Response): Promise<void> {
    const token = ViewersController.tokenOf(req);
    if (!token) throw new ViewerSessionEndedError();
    const account = await this.sessions.authenticate(token);
    this.ok(res, { loginId: account.loginId, name: account.name, ndid: account.ndid, access: account.access });
  }

  /** The pages a view-only login opened (the dashboard reports them; repeats are dropped). */
  async report(req: Request, res: Response): Promise<void> {
    const token = ViewersController.tokenOf(req);
    if (!token) throw new ViewerSessionEndedError();
    const account = await this.sessions.authenticate(token);
    const { events } = req.body as ViewerActivityBody;
    const recorded = await this.activity.track(
      account,
      events.map((e) => ({ action: "viewer.page_opened", summary: `Opened ${e.label}`, hid: e.hid ?? null, details: { page: e.page }, key: e.page })),
      req.ip,
    );
    this.ok(res, { recorded });
  }

  async proxy(req: Request, res: Response): Promise<void> {
    const token = ViewersController.tokenOf(req);
    if (!token) throw new ViewerSessionEndedError();
    const account = await this.sessions.authenticate(token);
    // mounted with router.use("/viewer/proxy"), so req.url is the rest: /core/eazotel/...
    await this.gateway.forward(req, res, account, token, req.url);
  }

  // ---- management (hotel dashboard) ----

  async list(req: Request, res: Response): Promise<void> {
    ViewersController.manager(req.auth!);
    this.ok(res, await this.accounts.page(req.auth!.ndid));
  }

  async suggest(req: Request, res: Response): Promise<void> {
    ViewersController.manager(req.auth!);
    const { name } = req.validated?.query as SuggestLoginIdQuery;
    this.ok(res, { loginId: await this.accounts.suggestLoginId(req.auth!.ndid, name) });
  }

  async create(req: Request, res: Response): Promise<void> {
    const actor = ViewersController.manager(req.auth!);
    this.created(res, await this.accounts.create(req.auth!.ndid, ViewersController.input(req.body as CreateViewerBody), actor, req.ip));
  }

  /** "Add several": every row checked first, then made one by one. */
  async createMany(req: Request, res: Response): Promise<void> {
    const actor = ViewersController.manager(req.auth!);
    const { viewers, access, checkOnly } = req.body as AddViewersBody;
    const result = await this.accounts.createMany(
      req.auth!.ndid,
      viewers.map(ViewersController.input),
      { ...(access ? { access } : {}), checkOnly: Boolean(checkOnly) },
      actor,
      req.ip,
    );
    this.ok(res, result);
  }

  /** A body row without empty fields. */
  static input(row: CreateViewerBody): NewViewerInput {
    const { name, loginId, password, access } = row;
    return {
      ...(name?.trim() ? { name } : {}),
      ...(loginId?.trim() ? { loginId } : {}),
      ...(password ? { password } : {}),
      ...(access ? { access } : {}),
    };
  }

  async resetPassword(req: Request, res: Response): Promise<void> {
    const actor = ViewersController.manager(req.auth!);
    const { id } = req.validated?.params as ViewerParams;
    const { password } = (req.body ?? {}) as ResetViewerPasswordBody;
    this.ok(res, await this.accounts.resetPassword(req.auth!.ndid, id, actor, req.ip, password || undefined));
  }

  async setEnabled(req: Request, res: Response): Promise<void> {
    const actor = ViewersController.manager(req.auth!);
    const { id } = req.validated?.params as ViewerParams;
    const { enabled, access } = req.body as SetViewerEnabledBody;
    let viewer = access ? await this.accounts.setAccess(req.auth!.ndid, id, access, actor, req.ip) : null;
    if (enabled !== undefined) viewer = await this.accounts.setEnabled(req.auth!.ndid, id, enabled, actor, req.ip);
    this.ok(res, viewer);
  }

  async remove(req: Request, res: Response): Promise<void> {
    const actor = ViewersController.manager(req.auth!);
    const { id } = req.validated?.params as ViewerParams;
    this.ok(res, await this.accounts.remove(req.auth!.ndid, id, actor, req.ip));
  }
}
