import { AppError, type ConvertibleToAppError } from "../../shared/errors/app-error.js";
import { GoogleAdsApiError } from "../google-ads/google-ads-api.error.js";

/** Why Google refused, as a stable code. */
export type GoogleProblem =
  | "SIGN_IN_EXPIRED"
  | "NO_ACCESS"
  | "API_DISABLED"
  | "RATE_LIMITED"
  | "INVALID_REQUEST"
  | "UNAVAILABLE";

const ANSWERS: Record<GoogleProblem, { status: number; code: string; message: string }> = {
  // never 401: the dashboard reads a 401 as "your own sign-in is over"
  SIGN_IN_EXPIRED: {
    status: 409,
    code: "GOOGLE_SIGN_IN_EXPIRED",
    message: "The Google sign-in has expired. Connect Google Analytics again.",
  },
  NO_ACCESS: { status: 409, code: "GOOGLE_NO_ACCESS", message: "The connected Google account has no access to this." },
  API_DISABLED: {
    status: 503,
    code: "GOOGLE_API_DISABLED",
    message: "This Google API is not enabled in our Google Cloud project.",
  },
  RATE_LIMITED: {
    status: 429,
    code: "GOOGLE_RATE_LIMITED",
    message: "Google is asking us to slow down. Try again in a few minutes.",
  },
  INVALID_REQUEST: { status: 422, code: "GOOGLE_REFUSED", message: "Google refused the request." },
  UNAVAILABLE: {
    status: 503,
    code: "GOOGLE_UNAVAILABLE",
    message: "Google did not answer. Try again in a few minutes.",
  },
};

/** An error from Google's OAuth, Analytics or Search Console. Google's own words are only for the logs. */
export class GoogleApiError extends Error implements ConvertibleToAppError {
  constructor(
    readonly problem: GoogleProblem,
    readonly googleMessage: string,
  ) {
    super(`${problem}: ${googleMessage.slice(0, 300)}`);
    this.name = "GoogleApiError";
  }

  toAppError(): AppError {
    const answer = ANSWERS[this.problem];
    return new AppError(answer.status, answer.code, answer.message, { cause: this });
  }

  static fromAnswer(status: number, text: string): GoogleApiError {
    const problem = GoogleApiError.problemOf(GoogleAdsApiError.classify(status, text));
    return new GoogleApiError(problem, text || `Google answered ${status}`);
  }

  /** Any failure of a call to Google (network, timeout, OAuth) as this error. */
  static from(err: unknown): GoogleApiError {
    if (err instanceof GoogleApiError) return err;
    if (err instanceof GoogleAdsApiError) {
      return new GoogleApiError(GoogleApiError.problemOf(err.problem), err.googleMessage);
    }
    return new GoogleApiError("UNAVAILABLE", err instanceof Error ? err.message : String(err));
  }

  /** The shared OAuth client and the classifier speak Google Ads' longer list of problems. */
  private static problemOf(problem: GoogleAdsApiError["problem"]): GoogleProblem {
    switch (problem) {
      case "SIGN_IN_EXPIRED":
      case "SIGN_IN_REJECTED":
        return "SIGN_IN_EXPIRED";
      case "NO_ACCESS":
      case "ACCOUNT_NOT_ENABLED":
        return "NO_ACCESS";
      case "API_DISABLED":
        return "API_DISABLED";
      case "RATE_LIMITED":
        return "RATE_LIMITED";
      case "TIMEOUT":
      case "GOOGLE_UNAVAILABLE":
        return "UNAVAILABLE";
      default:
        return "INVALID_REQUEST";
    }
  }
}
