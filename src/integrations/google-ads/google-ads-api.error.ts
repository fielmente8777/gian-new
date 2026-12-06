import { AppError, type ConvertibleToAppError } from "../../shared/errors/app-error.js";

/**
 * Why Google refused, as a stable code the screens can switch on, plus words staff and hotels
 * can act on. Google's own text is kept in `googleMessage` for the logs and the "details" line.
 */
export type GoogleAdsProblem =
  | "ACCESS_LEVEL_TEST_ONLY"
  | "SIGN_IN_EXPIRED"
  | "SIGN_IN_REJECTED"
  | "NO_ACCESS"
  | "ACCOUNT_NOT_ENABLED"
  | "API_DISABLED"
  | "DEVELOPER_TOKEN_INVALID"
  | "RATE_LIMITED"
  | "INVALID_REQUEST"
  | "POLICY"
  | "TIMEOUT"
  | "GOOGLE_UNAVAILABLE"
  | "UNKNOWN";

const CLOUD_ACCESS_PAGE = "https://console.cloud.google.com/google/ads-apis/overview";

const EXPLAIN: Record<GoogleAdsProblem, string> = {
  ACCESS_LEVEL_TEST_ONLY:
    "Google has approved our Google Cloud project for test accounts only, so real Google Ads accounts can't be read " +
    `or changed yet. Apply for Explorer or Basic access on the project's Google Ads API page (${CLOUD_ACCESS_PAGE}).`,
  SIGN_IN_EXPIRED: "The Google sign-in has expired or was removed. Connect Google Ads again.",
  SIGN_IN_REJECTED: "Google refused this saved sign-in (the OAuth client changed). Connect Google Ads again.",
  NO_ACCESS:
    "This Google login has no access to the Google Ads account (or only read access). Add it as a user in Google Ads " +
    "with Standard or Admin access.",
  ACCOUNT_NOT_ENABLED: "This Google Ads account is cancelled, suspended or not set up yet in Google Ads.",
  API_DISABLED: "The Google Ads API is not enabled in our Google Cloud project.",
  DEVELOPER_TOKEN_INVALID: "Google rejected our Google Ads developer token. Check GOOGLE_ADS_DEVELOPER_TOKEN.",
  RATE_LIMITED: "Google Ads is asking us to slow down. Try again in a few minutes.",
  INVALID_REQUEST: "Google Ads refused the request.",
  POLICY: "Google Ads refused this because of an ads policy.",
  TIMEOUT: "Google Ads did not answer in time. Try again.",
  GOOGLE_UNAVAILABLE: "Google Ads is not available right now. Try again in a few minutes.",
  UNKNOWN: "Google Ads refused the request.",
};

/** An error from Google (OAuth or the Google Ads API). */
export class GoogleAdsApiError extends Error implements ConvertibleToAppError {
  /** Words to show; Google's own reason is added for refusals we don't name. */
  readonly explanation: string;

  constructor(
    readonly status: number,
    readonly problem: GoogleAdsProblem,
    readonly googleMessage: string,
    readonly codes: readonly string[] = [],
    readonly requestId: string | null = null,
  ) {
    const base = EXPLAIN[problem];
    const withReason =
      (problem === "INVALID_REQUEST" || problem === "POLICY" || problem === "UNKNOWN") && googleMessage
        ? `${base} Google says: ${googleMessage.slice(0, 300)}`
        : base;
    super(withReason);
    this.name = "GoogleAdsApiError";
    this.explanation = withReason;
  }

  /**
   * The API's answer when Google's refusal reaches a route unhandled: 429 for "slow down", 503 when
   * trying later may work, else 422; code GOOGLE_ADS_REFUSED with the problem in `details[0].field`.
   */
  toAppError(): AppError {
    const status = this.problem === "RATE_LIMITED" ? 429 : this.retryable ? 503 : 422;
    return new AppError(status, "GOOGLE_ADS_REFUSED", this.explanation, {
      details: [{ field: this.problem, message: this.googleMessage.slice(0, 300) }],
      cause: this,
    });
  }

  /** True when trying again later may work (rate limit, timeout, Google down). */
  get retryable(): boolean {
    return this.problem === "RATE_LIMITED" || this.problem === "TIMEOUT" || this.problem === "GOOGLE_UNAVAILABLE";
  }

  /** True when the saved sign-in itself is broken and someone must connect again. */
  get signInBroken(): boolean {
    return this.problem === "SIGN_IN_EXPIRED" || this.problem === "SIGN_IN_REJECTED";
  }

  /**
   * True when the problem is about the sign-in or our Google Cloud project, so it hits every
   * account alike (not one cancelled or unreachable account). Only these are saved on a sign-in.
   */
  get affectsEveryAccount(): boolean {
    return (
      this.signInBroken ||
      this.problem === "ACCESS_LEVEL_TEST_ONLY" ||
      this.problem === "API_DISABLED" ||
      this.problem === "DEVELOPER_TOKEN_INVALID"
    );
  }

  /** Of several errors, the one to show: a whole-sign-in problem first, else the first one. */
  static mostImportant(errors: readonly unknown[]): unknown {
    return errors.find((e) => e instanceof GoogleAdsApiError && e.affectsEveryAccount) ?? errors[0];
  }

  /**
   * Turns Google's answer into a problem code. `text` is everything Google said (message, error
   * codes); the order matters: the most specific match first.
   */
  static classify(status: number, text: string): GoogleAdsProblem {
    if (/DEVELOPER_TOKEN_NOT_APPROVED|only approved for use with test accounts|apply for (Explorer|Basic)/i.test(text))
      return "ACCESS_LEVEL_TEST_ONLY";
    if (/invalid_grant|Token has been expired or revoked/i.test(text)) return "SIGN_IN_EXPIRED";
    if (/unauthorized_client|invalid_client/i.test(text)) return "SIGN_IN_REJECTED";
    if (/DEVELOPER_TOKEN_(PROHIBITED|INVALID)|developer token is not valid/i.test(text))
      return "DEVELOPER_TOKEN_INVALID";
    if (/SERVICE_DISABLED|has not been used in project|API has not been used|is disabled/i.test(text))
      return "API_DISABLED";
    if (/CUSTOMER_NOT_ENABLED|CUSTOMER_NOT_ACTIVE|not yet enabled or has been deactivated/i.test(text))
      return "ACCOUNT_NOT_ENABLED";
    if (/USER_PERMISSION_DENIED|NOT_ADS_USER|ACTION_NOT_PERMITTED|PERMISSION_DENIED|CUSTOMER_NOT_FOUND/i.test(text))
      return "NO_ACCESS";
    if (status === 429 || /RESOURCE_EXHAUSTED|RESOURCE_TEMPORARILY_EXHAUSTED|RATE_EXCEEDED|QUOTA/i.test(text))
      return "RATE_LIMITED";
    if (/POLICY_FINDING|policyViolation|POLICY_VIOLATION/i.test(text)) return "POLICY";
    if (
      status === 503 ||
      status === 502 ||
      status === 500 ||
      /UNAVAILABLE|INTERNAL_ERROR|DEADLINE_EXCEEDED/i.test(text)
    )
      return "GOOGLE_UNAVAILABLE";
    if (status === 401) return "SIGN_IN_EXPIRED";
    if (status === 403) return "NO_ACCESS";
    if (status === 400 || status === 404) return "INVALID_REQUEST";
    return "UNKNOWN";
  }

  static timeout(): GoogleAdsApiError {
    return new GoogleAdsApiError(504, "TIMEOUT", "timed out");
  }

  /** Any error, in words: a GoogleAdsApiError's explanation, else its message. */
  static words(error: unknown): string {
    if (error instanceof GoogleAdsApiError) return error.explanation;
    if (error instanceof Error) return error.message.slice(0, 300);
    return String(error).slice(0, 300);
  }
}
