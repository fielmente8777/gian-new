import { ForbiddenError, NotFoundError, ServiceUnavailableError } from "../../../shared/errors/http-errors.js";

export class GmailNotConfiguredError extends ServiceUnavailableError {
  constructor() {
    super("Gmail is not set up on this server yet.", { code: "GMAIL_NOT_CONFIGURED" });
  }
}

export class GoogleDriveNotConfiguredError extends ServiceUnavailableError {
  constructor() {
    super("Google Drive is not set up on this server yet.", { code: "GOOGLE_DRIVE_NOT_CONFIGURED" });
  }
}

/** the same answer the Integrations page gets for its other apps */
export class GmailOwnerOnlyError extends ForbiddenError {
  constructor() {
    super("Only the owner or an admin of the account can connect or disconnect apps.", {
      code: "INTEGRATIONS_OWNER_ONLY",
    });
  }
}

export class GmailPropertyNotFoundError extends NotFoundError {
  constructor() {
    super("This property was not found in the account.", { code: "INTEGRATION_PROPERTY_NOT_FOUND" });
  }
}
