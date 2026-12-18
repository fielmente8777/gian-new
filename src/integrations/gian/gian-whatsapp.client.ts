import { z } from "zod";

import type { WhatsappSender } from "../whatsapp/whatsapp-cloud.client.js";
import { WhatsappError } from "../whatsapp/whatsapp-cloud.client.js";

const TIMEOUT_MS = 20_000;

/**
 * Sends Eazotel's own alert templates (the OpenAI balance alert) through gian's private
 * POST /api/v1/internal/whatsapp/eazotel-alert: every WhatsApp still goes out from gian,
 * from Eazotel's number, until the old backend is retired. gian accepts only its list of alert
 * templates. Needs GIAN_INTERNAL_URL and GIAN_INTERNAL_TOKEN (the same as gian's INTERNAL_API_TOKEN).
 */
export class GianWhatsappClient implements WhatsappSender {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly request: typeof fetch = fetch,
  ) {}

  /** A client, or null when gian's internal link is not set up. */
  static from(baseUrl: string | undefined, token: string | undefined): GianWhatsappClient | null {
    return baseUrl && token ? new GianWhatsappClient(baseUrl, token) : null;
  }

  async sendTemplate({ to, template, language, params }: { to: string; template: string; language: string; params: string[] }) {
    let res: Response;
    try {
      res = await this.request(`${this.baseUrl.replace(/\/+$/, "")}/api/v1/internal/whatsapp/eazotel-alert`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-internal-token": this.token },
        body: JSON.stringify({ to, template, language, params }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new WhatsappError(503, "gian could not be reached to send the WhatsApp alert", null);
    }
    const body: unknown = await res.json().catch(() => null);
    const sent = z.object({ messageId: z.string().min(1) }).safeParse(body);
    if (res.ok && sent.success) return sent.data.messageId;
    const reason = z.object({ error: z.string() }).safeParse(body);
    throw new WhatsappError(res.status, reason.success ? reason.data.error : "gian did not send the WhatsApp alert", null);
  }
}
