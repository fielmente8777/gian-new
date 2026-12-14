const TIMEOUT_MS = 15_000;

/** Meta's answer to a WhatsApp Business call that failed. */
export class WhatsAppBusinessError extends Error {
  constructor(
    readonly status: number,
    readonly metaCode: number | null,
    readonly metaSubcode: number | null,
    message: string,
  ) {
    super(message);
    this.name = "WhatsAppBusinessError";
  }

  /** The number or account is already gone on Meta's side: nothing left to undo (same rule as gian). */
  get alreadyGone(): boolean {
    return this.status === 404 || this.metaCode === 803 || (this.metaCode === 100 && this.metaSubcode === 33);
  }
}

/** The two Meta calls disconnecting a hotel's WhatsApp makes. Tests use a fake. */
export interface WhatsAppBusiness {
  /** takes the number off the Cloud API (never for a coexistence number) */
  deregister(phoneNumberId: string): Promise<void>;
  /** Meta stops sending this WhatsApp Business account's webhooks to the app */
  unsubscribeWaba(wabaId: string): Promise<void>;
}

/**
 * Calls made with Eazotel's Meta system user token (gian's SYSTEM_USER_ACCESS_TOKEN), which has
 * access to every WhatsApp Business account shared with the app. A number or account already gone
 * counts as done.
 */
export class WhatsAppBusinessClient implements WhatsAppBusiness {
  constructor(
    private readonly systemUserToken: string,
    private readonly version: string,
  ) {}

  async deregister(phoneNumberId: string): Promise<void> {
    await this.call("POST", `/${encodeURIComponent(phoneNumberId)}/deregister`);
  }

  async unsubscribeWaba(wabaId: string): Promise<void> {
    await this.call("DELETE", `/${encodeURIComponent(wabaId)}/subscribed_apps`);
  }

  private async call(method: "POST" | "DELETE", path: string): Promise<void> {
    const res = await fetch(`https://graph.facebook.com/${this.version}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.systemUserToken}`, "content-type": "application/json" },
      ...(method === "POST" ? { body: "{}" } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) return;
    const body = (await res.json().catch(() => null)) as {
      error?: { message?: string; code?: number; error_subcode?: number };
    } | null;
    const error = new WhatsAppBusinessError(
      res.status,
      body?.error?.code ?? null,
      body?.error?.error_subcode ?? null,
      body?.error?.message ?? `Meta answered ${res.status}`,
    );
    if (!error.alreadyGone) throw error;
  }
}
