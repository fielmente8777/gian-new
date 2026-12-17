import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  TooManyRequestsError,
} from "../../../shared/errors/http-errors.js";

export class GoogleBusinessNotConfiguredError extends ServiceUnavailableError {
  constructor() {
    super("Google reviews are not set up on this server yet", { code: "GOOGLE_BUSINESS_NOT_CONFIGURED" });
  }
}

export class GoogleBusinessNotConnectedError extends NotFoundError {
  constructor() {
    super("Connect Google Business Profile first.", { code: "GOOGLE_BUSINESS_NOT_CONNECTED" });
  }
}

export class SeoAccessDeniedError extends ForbiddenError {
  constructor() {
    super("You need SEO access for Google reviews", { code: "PERMISSION_DENIED" });
  }
}

export class LocationNotFoundError extends NotFoundError {
  constructor() {
    super("This Google listing isn't connected to your account.", { code: "LOCATION_NOT_FOUND" });
  }
}

export class ReviewNotFoundError extends NotFoundError {
  constructor() {
    super("Review not found. Sync the reviews and try again.", { code: "REVIEW_NOT_FOUND" });
  }
}

export class ReviewAlreadyRepliedError extends ConflictError {
  constructor() {
    super("This review already has a reply, or one is being posted right now.", { code: "REVIEW_ALREADY_REPLIED" });
  }
}

export class SyncTooSoonError extends TooManyRequestsError {
  constructor(seconds: number) {
    super(`Synced a moment ago. Try again in ${seconds} seconds.`, { code: "SYNC_TOO_SOON" });
  }
}
