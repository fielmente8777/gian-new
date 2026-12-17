// Public API of the notifications module. Other modules import from here only.
export { NotificationsModule, type NotificationsModuleDeps } from "./notifications.module.js";
export { NotificationsService, NOTIFICATION_TYPES } from "./services/notifications.service.js";
export type * from "./types/notifications.types.js";
