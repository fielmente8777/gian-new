import type { Request, Response } from "express";

import { ForbiddenError } from "../../../shared/errors/http-errors.js";
import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type {
  HidQuery,
  NotificationIds,
  NotificationListQuery,
  PreferencesBody,
  ReadAllQuery,
} from "../dtos/notifications.dto.js";
import type { NotificationsService } from "../services/notifications.service.js";
import type { Viewer } from "../types/notifications.types.js";

/** /api/v1/notifications: the dashboard bell. HTTP only. */
export class NotificationsController extends BaseController {
  constructor(private readonly notifications: NotificationsService) {
    super();
  }

  /** The signed-in user, on the property asked for (which they must be allowed to open). */
  static viewer(req: Request): Viewer {
    const ctx = AuthContext.of(req);
    const hid = (req.validated?.query as HidQuery | undefined)?.hid ?? null;
    if (hid && !ctx.canOpenProperty(hid)) {
      throw new ForbiddenError("You don't have access to this property", { code: "PROPERTY_ACCESS_DENIED" });
    }
    return { ndid: ctx.ndid, userId: ctx.email, hid };
  }

  private static ids(req: Request): string[] {
    const id = (req.validated?.params as { id?: string } | undefined)?.id;
    return id ? [id] : ((req.body as NotificationIds | undefined)?.ids ?? []);
  }

  async list(req: Request, res: Response): Promise<void> {
    const q = req.validated?.query as NotificationListQuery;
    const { hid: _hid, ...options } = q;
    this.ok(res, await this.notifications.list(NotificationsController.viewer(req), options));
  }

  async unreadCount(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.notifications.unreadCount(NotificationsController.viewer(req)));
  }

  async read(req: Request, res: Response): Promise<void> {
    const modified = await this.notifications.markRead(NotificationsController.viewer(req), NotificationsController.ids(req));
    this.ok(res, { modified });
  }

  async unread(req: Request, res: Response): Promise<void> {
    const modified = await this.notifications.markUnread(NotificationsController.viewer(req), NotificationsController.ids(req));
    this.ok(res, { modified });
  }

  async readAll(req: Request, res: Response): Promise<void> {
    const { category } = req.validated?.query as ReadAllQuery;
    this.ok(res, { modified: await this.notifications.markAllRead(NotificationsController.viewer(req), category) });
  }

  async archive(req: Request, res: Response): Promise<void> {
    const modified = await this.notifications.archive(NotificationsController.viewer(req), NotificationsController.ids(req));
    this.ok(res, { modified });
  }

  async preferences(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.notifications.preferences(NotificationsController.viewer(req)));
  }

  async updatePreferences(req: Request, res: Response): Promise<void> {
    const body = req.body as PreferencesBody;
    this.ok(res, await this.notifications.updatePreferences(NotificationsController.viewer(req), body));
  }
}
