import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  UnprocessableError,
} from "../../../shared/errors/http-errors.js";

// Stable codes: the dashboard and the admin console switch on `code`, never on the message.

/** Connecting and disconnecting apps is for the owner or an admin of the account. */
export class IntegrationsOwnerOnlyError extends ForbiddenError {
  constructor() {
    super("Only the owner or an admin of the account can connect or disconnect apps.", {
      code: "INTEGRATIONS_OWNER_ONLY",
    });
  }
}

/** The property is not one of the client's (or the signed-in member is not assigned to it). */
export class IntegrationPropertyNotFoundError extends NotFoundError {
  constructor() {
    super("This property was not found in the account.", { code: "INTEGRATION_PROPERTY_NOT_FOUND" });
  }
}

/** Something this server needs for the step is not set in its env. */
export class IntegrationNotConfiguredError extends ServiceUnavailableError {
  constructor(what: string, code = "INTEGRATION_NOT_CONFIGURED") {
    super(`${what} is not set up on this server yet.`, { code });
  }
}

/** "Sign in with Meta" or the webhook relay without the Meta app's env. */
export class MetaNotConfiguredError extends IntegrationNotConfiguredError {
  constructor(what = "Sign in with Meta") {
    super(what, "META_NOT_CONFIGURED");
  }
}

/** Meta refused a WhatsApp disconnect step; nothing was marked disconnected. */
export class WhatsAppDisconnectFailedError extends UnprocessableError {
  constructor(reason: string) {
    super(`Meta refused to disconnect this WhatsApp number: ${reason}. Nothing was changed; try again.`, {
      code: "WHATSAPP_DISCONNECT_FAILED",
    });
  }
}

/** Someone is already disconnecting this WhatsApp number. */
export class WhatsAppBusyError extends BadRequestError {
  constructor() {
    super("This WhatsApp number is already being disconnected. Wait a minute and refresh.", {
      code: "WHATSAPP_DISCONNECT_BUSY",
    });
  }
}
