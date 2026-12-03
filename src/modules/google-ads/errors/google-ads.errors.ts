import { AppError } from "../../../shared/errors/app-error.js";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  TooManyRequestsError,
} from "../../../shared/errors/http-errors.js";
import { GoogleAdsApiError } from "../../../integrations/google-ads/google-ads-api.error.js";

// Stable codes: the admin console and the hotel dashboard switch on `code`, never on the message.

export class GoogleAdsNotConfiguredError extends ServiceUnavailableError {
  constructor(missing: string) {
    super(`Google Ads is not set up on the server yet (${missing}).`, { code: "GOOGLE_ADS_NOT_CONFIGURED" });
  }
}

export class GoogleAdsConnectionNotFoundError extends NotFoundError {
  constructor() {
    super("This Google sign-in was not found.", { code: "GOOGLE_ADS_CONNECTION_NOT_FOUND" });
  }
}

export class GoogleAdsAccountNotFoundError extends NotFoundError {
  constructor(message = "This Google Ads account is not reachable from any connected Google sign-in.") {
    super(message, { code: "GOOGLE_ADS_ACCOUNT_NOT_FOUND" });
  }
}

/** The account isn't linked to this client (or not to anyone). Same answer either way. */
export class GoogleAdsAccountNotLinkedError extends NotFoundError {
  constructor() {
    super("This Google Ads account is not linked to your hotel.", { code: "GOOGLE_ADS_ACCOUNT_NOT_LINKED" });
  }
}

export class GoogleAdsAccountTakenError extends ConflictError {
  constructor() {
    super("This Google Ads account is already linked to another business. Ask Eazotel support to move it.", {
      code: "GOOGLE_ADS_ACCOUNT_TAKEN",
    });
  }
}

/** The account is reached through Eazotel's agency sign-in: only staff link it. */
export class GoogleAdsAccountManagedError extends ForbiddenError {
  constructor() {
    super("Eazotel manages this Google Ads account. Ask your Eazotel account manager to link it to your hotel.", {
      code: "GOOGLE_ADS_ACCOUNT_MANAGED",
    });
  }
}

export class GoogleAdsManagerAccountError extends BadRequestError {
  constructor() {
    super("This is a manager account (it holds other accounts). Pick one of the ad accounts inside it.", {
      code: "GOOGLE_ADS_MANAGER_ACCOUNT",
    });
  }
}

/** A hotel tried to connect the Google login Eazotel uses for all clients. */
export class GoogleAdsAgencyLoginError extends ForbiddenError {
  constructor() {
    super(
      "This is Eazotel's own Google login. It can't be connected to one hotel. Sign in with the hotel's Google account, " +
        "or ask your Eazotel account manager to link your Google Ads account.",
      { code: "GOOGLE_ADS_AGENCY_LOGIN" },
    );
  }
}

export class GoogleAdsOwnerOnlyError extends ForbiddenError {
  constructor() {
    super("Only the account owner or an admin can connect or change Google Ads.", { code: "GOOGLE_ADS_OWNER_ONLY" });
  }
}

export class GoogleAdsSignInExpiredError extends AppError {
  constructor() {
    super(400, "GOOGLE_ADS_SIGN_IN_EXPIRED", "The Google sign-in took too long or was already used. Start again.");
  }
}

export class GoogleAdsTooManySyncsError extends TooManyRequestsError {
  constructor(limit: number) {
    super(`This account was synced ${limit} times today. The daily sync keeps it up to date; try again tomorrow.`, {
      code: "GOOGLE_ADS_TOO_MANY_SYNCS",
    });
  }
}

export class GoogleAdsTooManyChangesError extends TooManyRequestsError {
  constructor() {
    super("Too many Google Ads changes in the last hour. Try again later.", { code: "GOOGLE_ADS_TOO_MANY_CHANGES" });
  }
}

export class GoogleAdsInvalidChangeError extends BadRequestError {
  constructor(message: string) {
    super(message, { code: "GOOGLE_ADS_INVALID_CHANGE" });
  }
}

export class GoogleAdsLeadFormNotFoundError extends NotFoundError {
  constructor() {
    super("This lead form was not found in the Google Ads account.", { code: "GOOGLE_ADS_LEAD_FORM_NOT_FOUND" });
  }
}

/** Google refused. The problem code (ACCESS_LEVEL_TEST_ONLY, NO_ACCESS ...) is in `details`. */
export class GoogleAdsRefusedError extends AppError {
  constructor(error: GoogleAdsApiError) {
    const status = error.problem === "RATE_LIMITED" ? 429 : error.retryable ? 503 : 422;
    super(status, "GOOGLE_ADS_REFUSED", error.explanation, {
      details: [{ field: error.problem, message: error.googleMessage.slice(0, 300) }],
      cause: error,
    });
  }

  /** Google's errors as API errors; anything else unchanged. */
  static wrap(error: unknown): unknown {
    return error instanceof GoogleAdsApiError ? new GoogleAdsRefusedError(error) : error;
  }
}
