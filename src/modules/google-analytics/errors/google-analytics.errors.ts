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
  /** `own`: the websites Google Analytics saw on this property, which are accepted. */
  constructor(wanted: string, own: string[]) {
    super(
      own.length
        ? `${wanted} isn't a website your Google Analytics property has recorded visits on. Enter ${
            own.length === 1 ? own[0] : `one of: ${own.join(", ")}`
          }.`
        : `Google Analytics hasn't recorded any visits on your website in the last 90 days, so we can't confirm ${wanted} is yours. Check the Analytics tag is on your website, then try again after a day of visits.`,
      { code: "SEARCH_CONSOLE_SITE_NOT_YOURS" },
    );
  }
}

export class SiteNotFoundError extends UnprocessableError {
  constructor(domain: string, email: string) {
    super(
      `${email} can't see ${domain} in Google Search Console. In Search Console, open ${domain} → Settings → Users and permissions, add ${email}, then save again.`,
      { code: "SEARCH_CONSOLE_SITE_NOT_FOUND" },
    );
  }
}
