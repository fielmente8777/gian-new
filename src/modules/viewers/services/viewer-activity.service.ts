import type { ActivityRecorder, ViewerAccount } from "../types/viewers.types.js";

export interface ViewerEvent {
  /** viewer.page_opened | viewer.leads_exported | viewer.lead_opened | viewer.recording_played | viewer.export_code_requested */
  action: string;
  summary: string;
  hid?: string | null;
  details?: Record<string, string | number | boolean | null>;
  /** what makes two events the same (e.g. the lead id); defaults to the summary */
  key?: string;
}

// the same thing done again within this time is one line, not many (a page re-renders, a list
// re-fetches); bounded so a long-running server can't grow it forever
const REPEAT_MS = 5 * 60_000;
const MAX_REMEMBERED = 5_000;

/**
 * What a view-only login did, in the hotel activity log (team module), so the owner and Eazotel
 * staff see it like everyone else's activity. Reads are not logged one by one: the gateway logs
 * the meaningful ones (exports, a lead opened, a recording played, the export code asked for) and
 * the dashboard reports the pages opened. Never throws: tracking must not break a page.
 */
export class ViewerActivity {
  private readonly seen = new Map<string, number>();

  constructor(
    private readonly record: ActivityRecorder,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async track(account: ViewerAccount, events: ViewerEvent[], ip?: string): Promise<number> {
    const fresh = events.filter((e) => this.firstIn(`${account.id}|${e.action}|${e.key ?? e.summary}|${e.hid ?? ""}`));
    if (fresh.length === 0) return 0;
    try {
      await this.record(
        fresh.map((e) => ({
          ndid: account.ndid,
          hid: e.hid ?? null,
          actor: { kind: "member" as const, id: account.userId, email: account.loginId, name: account.name },
          source: "dashboard" as const,
          action: e.action,
          summary: e.summary.slice(0, 200),
          details: { viewer: account.loginId, ...(e.details ?? {}) },
          ip: ip ?? null,
        })),
      );
    } catch {
      // the log is a convenience; the page still works
      return 0;
    }
    return fresh.length;
  }

  /**
   * The event a gateway read stands for, or null for ordinary reads. `key` is the cleaned path
   * key, `query` the request's query.
   */
  static fromRead(service: string, method: string, key: string, query: Record<string, unknown>): ViewerEvent | null {
    const hid = typeof query.hid === "string" ? query.hid : typeof query.hId === "string" ? query.hId : null;
    if (service !== "node") return null;
    if (method === "GET" && key === "/api/v1/leads/get" && query.is_export) {
      const filters: Record<string, string> = {};
      for (const name of ["created_from", "stage", "source", "from", "to", "search", "assignee"]) {
        const v = query[name];
        if (typeof v === "string" && v) filters[name] = v.slice(0, 60);
      }
      const range = filters.from && filters.to ? ` (${filters.from} to ${filters.to})` : "";
      return { action: "viewer.leads_exported", summary: `Exported leads${range}`, hid, details: filters, key: JSON.stringify(filters) };
    }
    const lead = /^\/api\/v1\/leads\/get\/([a-f0-9]{24})$/.exec(key);
    if (method === "GET" && lead) return { action: "viewer.lead_opened", summary: "Opened a lead", hid, details: { leadId: lead[1]! }, key: lead[1] };
    const call = /^\/api\/v1\/call\/recording\/([^/]+)$/.exec(key);
    if (method === "GET" && call) {
      return { action: "viewer.recording_played", summary: "Played a call recording", hid, details: { callSid: call[1]! }, key: call[1] };
    }
    if (method === "POST" && key === "/api/v1/otp/send-otp") {
      return { action: "viewer.export_code_requested", summary: "Asked for the export code (sent to the owner)", hid };
    }
    return null;
  }

  private firstIn(key: string): boolean {
    const at = this.now();
    const last = this.seen.get(key);
    if (last !== undefined && at - last < REPEAT_MS) return false;
    if (this.seen.size >= MAX_REMEMBERED) this.seen.clear();
    this.seen.set(key, at);
    return true;
  }
}
