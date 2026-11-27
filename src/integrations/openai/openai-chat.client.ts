import { ServiceUnavailableError } from "../../shared/errors/http-errors.js";

const URL = "https://api.openai.com/v1/chat/completions";
const TIMEOUT_MS = 25_000;
const ATTEMPTS = 2;

export class OpenAiChatError extends ServiceUnavailableError {
  constructor(readonly upstreamStatus: number | null) {
    super("The AI is not available right now", { code: "OPENAI_CHAT_FAILED" });
  }
}

/**
 * A small OpenAI chat client for JSON answers (Chat Completions, json_object mode, temperature 0).
 * One request at a time per call, 25 s timeout, one retry on 429 / 5xx. Never logs the key or
 * what was sent.
 */
export class OpenAiChatClient {
  constructor(
    private readonly key: string,
    private readonly model: string,
    private readonly request: typeof fetch = fetch,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  async json(system: string, user: string, maxTokens = 1200): Promise<unknown> {
    let lastStatus: number | null = null;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      let res: Response;
      try {
        res = await this.request(URL, {
          method: "POST",
          headers: { Authorization: `Bearer ${this.key}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: this.model,
            temperature: 0,
            max_tokens: maxTokens,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: system },
              { role: "user", content: user },
            ],
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        lastStatus = null;
        if (attempt < ATTEMPTS) await this.sleep(1000);
        continue;
      }
      if (res.ok) {
        const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
        try {
          return JSON.parse(body.choices?.[0]?.message?.content ?? "");
        } catch {
          throw new OpenAiChatError(res.status);
        }
      }
      lastStatus = res.status;
      if (res.status !== 429 && res.status < 500) break;
      if (attempt < ATTEMPTS) await this.sleep(2000);
    }
    throw new OpenAiChatError(lastStatus);
  }
}
