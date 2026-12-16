import type { Logger } from "../../../shared/logger/logger.js";
import type { LeadNotifier } from "../types/leads.types.js";

/**
 * Hands a new lead to gian (WhatsApp auto-reply to the guest, alerts to the hotel): the same
 * call, with the same body, that nexon's /eazotel/addcontacts makes. Fire and forget: the lead
 * is already saved, and a failure here is only logged.
 */
export class GianLeadNotifier implements LeadNotifier {
  constructor(
    private readonly url: string,
    private readonly logger: Logger,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  newLead(lead: Parameters<LeadNotifier["newLead"]>[0]): void {
    if (!this.url) return;
    void this.fetchImpl(this.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ndid: lead.ndid,
        hid: lead.hid,
        email: lead.email,
        phone: lead.phone,
        source_url: lead.sourceUrl,
        name: lead.name,
        created_from: lead.source,
        message: lead.message,
      }),
      signal: AbortSignal.timeout(20_000),
    })
      .then((res) => {
        if (!res.ok) this.logger.warn({ status: res.status, ndid: lead.ndid }, "gian lead auto-reply answered with an error");
      })
      .catch((err: unknown) => this.logger.warn({ err, ndid: lead.ndid }, "gian lead auto-reply failed"));
  }
}
