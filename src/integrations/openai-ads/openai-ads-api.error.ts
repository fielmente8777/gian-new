import { AppError, type ConvertibleToAppError } from "../../shared/errors/app-error.js";

/** Why OpenAI refused, as a stable code the screens can switch on. */
export type OpenAiAdsProblem =
  "KEY_INVALID" | "NO_ACCESS" | "RATE_LIMITED" | "INVALID_REQUEST" | "TIMEOUT" | "UNAVAILABLE" | "UNKNOWN";

const EXPLAIN: Record<OpenAiAdsProblem, string> = {
  KEY_INVALID:
    "OpenAI did not accept this key. Create a new one in ChatGPT Ads Manager (Settings → General → API Keys) and " +
    "paste all of it. A key from platform.openai.com does not work here.",
  NO_ACCESS: "This key may not read the ad account. Create a key with read access in ChatGPT Ads Manager.",
  RATE_LIMITED: "OpenAI is asking us to slow down. Try again in a few minutes.",
  INVALID_REQUEST: "OpenAI refused the request.",
  TIMEOUT: "ChatGPT Ads did not answer in time. Try again.",
  UNAVAILABLE: "ChatGPT Ads is not available right now. Try again in a few minutes.",
  UNKNOWN: "OpenAI refused the request.",
};

/** An error from the OpenAI Ads API. OpenAI's own words are kept without any key they repeat. */
export class OpenAiAdsApiError extends Error implements ConvertibleToAppError {
  readonly openAiMessage: string;

  constructor(
    readonly status: number,
    readonly problem: OpenAiAdsProblem,
    openAiMessage = "",
    /** how long OpenAI asked us to wait, when it said */
    readonly retryAfterMs: number | null = null,
  ) {
    const said = OpenAiAdsApiError.withoutKeys(openAiMessage).slice(0, 300);
    const addReason = (problem === "INVALID_REQUEST" || problem === "UNKNOWN") && said;
    super(addReason ? `${EXPLAIN[problem]} OpenAI says: ${said}` : EXPLAIN[problem]);
    this.name = "OpenAiAdsApiError";
    this.openAiMessage = said;
  }

  /** Never a 401: the dashboard signs people out on any 401 (see dashboard-new's README). */
  toAppError(): AppError {
    const status = this.problem === "RATE_LIMITED" ? 429 : this.retryable ? 503 : 422;
    return new AppError(status, "CHATGPT_ADS_REFUSED", this.message, {
      details: [{ field: this.problem, message: this.message }],
      cause: this,
    });
  }

  get retryable(): boolean {
    return this.problem === "RATE_LIMITED" || this.problem === "TIMEOUT" || this.problem === "UNAVAILABLE";
  }

  /** The key itself is the problem: nothing works until the hotel pastes another one. */
  get keyBroken(): boolean {
    return this.problem === "KEY_INVALID" || this.problem === "NO_ACCESS";
  }

  static classify(status: number): OpenAiAdsProblem {
    if (status === 401) return "KEY_INVALID";
    if (status === 403) return "NO_ACCESS";
    if (status === 429) return "RATE_LIMITED";
    if (status === 408 || status === 504) return "TIMEOUT";
    if (status >= 500) return "UNAVAILABLE";
    if (status >= 400) return "INVALID_REQUEST";
    return "UNKNOWN";
  }

  /** OpenAI repeats part of a wrong key in its message; it must not reach a log or a screen. */
  static withoutKeys(text: string): string {
    return text.replace(/\bsk-[\w*.-]+/gi, "[key]");
  }

  static words(error: unknown): string {
    return OpenAiAdsApiError.withoutKeys(error instanceof Error ? error.message : String(error)).slice(0, 300);
  }
}
