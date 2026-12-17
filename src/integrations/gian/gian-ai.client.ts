import { z } from "zod";

import { AppError } from "../../shared/errors/app-error.js";

const TIMEOUT_MS = 45_000;

export interface ReviewReplyInput {
  ndid: string;
  reviewId: string;
  reviewerName: string;
  starRating: string;
  comment: string;
  locationName: string;
  tone: "professional" | "friendly" | "luxury";
  signature?: string;
}

/** AI work gian does for gian-new, charged to the hotel's AI credits there. Tests use a fake. */
export interface GianAi {
  /** false when GIAN_INTERNAL_URL / GIAN_INTERNAL_TOKEN are not set */
  readonly configured: boolean;
  reviewReply(input: ReviewReplyInput): Promise<string>;
}

/** Codes gian answers when the hotel can't use AI right now (nothing was charged). */
export const AI_BLOCKED_CODES = ["AI_CREDITS_INSUFFICIENT", "WALLET_SUSPENDED", "AI_PRICING_MISSING"] as const;

export class AiUnavailableError extends AppError {
  constructor(message = "The AI reply could not be written. Try again in a minute.") {
    super(503, "AI_UNAVAILABLE", message);
  }
}

const errorSchema = z.object({ code: z.string().optional(), message: z.string().optional() }).passthrough();

/**
 * gian's private POST /api/v1/internal/ai/review-reply. gian keeps the AI credit wallet, so the
 * credits are charged in one place. A "no credits" answer keeps gian's code and status (402/403),
 * so the dashboard shows the same notice as for gian's own AI features.
 */
export class GianAiClient implements GianAi {
  readonly configured: boolean;

  constructor(
    private readonly baseUrl: string | undefined,
    private readonly token: string | undefined,
  ) {
    this.configured = Boolean(baseUrl && token);
  }

  async reviewReply(input: ReviewReplyInput): Promise<string> {
    if (!this.baseUrl || !this.token) throw new AiUnavailableError("AI replies are not set up on this server yet.");
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl.replace(/\/+$/, "")}/api/v1/internal/ai/review-reply`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-internal-token": this.token },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new AiUnavailableError();
    }
    const body: unknown = await res.json().catch(() => null);
    if (res.ok) {
      const reply = z.object({ reply: z.string().min(1) }).safeParse(body);
      if (reply.success) return reply.data.reply.slice(0, 4000);
      throw new AiUnavailableError();
    }
    const err = errorSchema.safeParse(body);
    const code = err.data?.code;
    if (code && (AI_BLOCKED_CODES as readonly string[]).includes(code)) {
      throw new AppError(res.status === 403 ? 403 : 402, code, err.data?.message || "No AI credits left.");
    }
    throw new AiUnavailableError();
  }

  static isBlocked(err: unknown): boolean {
    return err instanceof AppError && (AI_BLOCKED_CODES as readonly string[]).includes(err.code);
  }
}
