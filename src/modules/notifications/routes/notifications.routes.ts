import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { NotificationsController } from "../controllers/notifications.controller.js";
import {
  HidQueryDto,
  modifiedSchema,
  NotificationIdParamsDto,
  NotificationIdsDto,
  NotificationListQueryDto,
  notificationPageSchema,
  PreferencesDto,
  preferencesSchema,
  ReadAllQueryDto,
  unreadCountSchema,
} from "../dtos/notifications.dto.js";

const ERRORS = { 403: "PROPERTY_ACCESS_DENIED" };

/** /api/v1/notifications/* : the dashboard bell (gian keeps raising and pushing them live). */
export class NotificationsRoutes extends BaseRoutes {
  constructor(c: NotificationsController, auth: AuthenticateMiddleware) {
    super("/notifications", { tag: "Notifications" });
    const signedIn = auth.require();

    this.get(
      "/",
      {
        summary: "The bell's notifications, newest first",
        description:
          "This property's plus the account-wide ones, without muted types. Empty while the subscription is " +
          "paused or has ended. Page with `cursor` = the last page's nextCursor. Replaces gian GET /api/v1/notifications.",
        query: NotificationListQueryDto,
        response: { schema: notificationPageSchema },
        errors: ERRORS,
      },
      signedIn,
      c.list,
    );
    this.get(
      "/unread-count",
      {
        summary: "Unread notifications, in all and per category",
        query: HidQueryDto,
        response: { schema: unreadCountSchema },
        errors: ERRORS,
      },
      signedIn,
      c.unreadCount,
    );
    this.patch(
      "/read-all",
      { summary: "Mark all read (or all of one category)", query: ReadAllQueryDto, response: { schema: modifiedSchema }, errors: ERRORS },
      signedIn,
      c.readAll,
    );
    this.patch(
      "/read",
      { summary: "Mark some read", query: HidQueryDto, body: NotificationIdsDto, response: { schema: modifiedSchema }, errors: ERRORS },
      signedIn,
      c.read,
    );
    this.delete(
      "/",
      {
        summary: "Remove some, for this user only",
        description: "Team mates keep theirs. Removed ones count as read.",
        query: HidQueryDto,
        body: NotificationIdsDto,
        response: { schema: modifiedSchema },
        errors: ERRORS,
      },
      signedIn,
      c.archive,
    );
    this.get(
      "/preferences",
      {
        summary: "This user's muted types",
        query: HidQueryDto,
        response: { schema: preferencesSchema },
        errors: ERRORS,
      },
      signedIn,
      c.preferences,
    );
    this.put(
      "/preferences",
      {
        summary: "Change this user's muted types and push switch",
        description: "Unknown types are dropped; what isn't sent stays as it was.",
        query: HidQueryDto,
        body: PreferencesDto,
        response: { schema: preferencesSchema },
        errors: ERRORS,
      },
      signedIn,
      c.updatePreferences,
    );
    this.patch(
      "/:id/read",
      { summary: "Mark one read", params: NotificationIdParamsDto, query: HidQueryDto, response: { schema: modifiedSchema }, errors: ERRORS },
      signedIn,
      c.read,
    );
    this.patch(
      "/:id/unread",
      { summary: "Mark one unread", params: NotificationIdParamsDto, query: HidQueryDto, response: { schema: modifiedSchema }, errors: ERRORS },
      signedIn,
      c.unread,
    );
    this.delete(
      "/:id",
      { summary: "Remove one, for this user only", params: NotificationIdParamsDto, query: HidQueryDto, response: { schema: modifiedSchema }, errors: ERRORS },
      signedIn,
      c.archive,
    );
  }
}
