import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  UnprocessableError,
} from "../../../shared/errors/http-errors.js";

export class GoogleNotConfiguredError extends ServiceUnavailableError {
  constructor() {
    super("Google Analytics is not set up on this server yet", { code: "GOOGLE_NOT_CONFIGURED" });
  }
}

export class GoogleNotConnectedError extends NotFoundError {
  constructor() {
    super("Google Analytics is not connected.", { code: "GOOGLE_NOT_CONNECTED" });
  }
}

export class GoogleSignInNeededError extends ForbiddenError {
  constructor() {
    super("Sign in with Google first", { code: "GOOGLE_SIGN_IN_NEEDED" });
  }
}

export class UnknownAnalyticsPropertyError extends UnprocessableError {
  constructor() {
    super("The Google account you signed in with can't open this Analytics property", {
      code: "UNKNOWN_ANALYTICS_PROPERTY",
    });
  }
}

export class SearchConsoleNotSetUpError extends ConflictError {
  constructor() {
    super("Search Console isn't set up for this property yet", { code: "SEARCH_CONSOLE_NOT_SET_UP" });
  }
}

export class SiteNotYoursError extends UnprocessableError {
  constructor() {
    super("This isn't the website your Google Analytics property measures", { code: "SEARCH_CONSOLE_SITE_NOT_YOURS" });
  }
}

export class SiteNotFoundError extends UnprocessableError {
  constructor(domain: string) {
    super(
      `The connected Google account has no access to ${domain} in Search Console. Add it there as a user, then save again.`,
      { code: "SEARCH_CONSOLE_SITE_NOT_FOUND" },
    );
  }
}
