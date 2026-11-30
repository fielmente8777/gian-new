import { randomUUID } from "node:crypto";

import type { MailMessage, Mailer } from "../../../integrations/mail/mailer.js";
import type {
  ActivityEntry,
  ActivityQuery,
  ActivityStore,
  NewActivityEntry,
  WelcomeEmailJob,
  WelcomeEmailState,
  WelcomeEmailStore,
} from "../types/team.types.js";

/** Same rules as WelcomeEmailRepository, in memory. */
export class InMemoryWelcomeEmails implements WelcomeEmailStore {
  readonly rows = new Map<string, WelcomeEmailState & { token: string }>();
  /** what the email says, as stored for gian */
  readonly jobs = new Map<string, Omit<WelcomeEmailJob, "token">>();

  async claim(
    job: Omit<WelcomeEmailJob, "token">,
    by: string | null,
    { resend, now, staleMs, cooldownMs }: { resend: boolean; now: Date; staleMs: number; cooldownMs: number },
  ) {
    const row = this.rows.get(job.userId);
    const takeable =
      !row ||
      row.status === "failed" ||
      ((row.status === "queued" || row.status === "sending") && row.requestedAt.getTime() < now.getTime() - staleMs) ||
      (resend && row.status === "sent" && row.sentAt!.getTime() < now.getTime() - cooldownMs);
    if (!takeable) {
      if (row.status === "sent") return { refused: resend ? ("cooldown" as const) : ("already_sent" as const) };
      return { refused: "already_queued" as const };
    }
    const token = randomUUID();
    this.jobs.set(job.userId, job);
    this.rows.set(job.userId, {
      status: "queued",
      requestedAt: now,
      requestedBy: by,
      sentAt: row?.sentAt ?? null,
      error: null,
      sends: row?.sends ?? 0,
      token,
    });
    return { token };
  }

  async start(userId: string, token: string) {
    const row = this.rows.get(userId);
    if (!row || row.token !== token || row.status !== "queued") return false;
    row.status = "sending";
    return true;
  }

  async finish(userId: string, token: string, result: { ok: true } | { ok: false; error: string }, now: Date) {
    const row = this.rows.get(userId);
    if (!row || row.token !== token || row.status !== "sending") return;
    if (result.ok) Object.assign(row, { status: "sent", sentAt: now, error: null, sends: row.sends + 1 });
    else Object.assign(row, { status: "failed", error: result.error });
  }

  async states(userIds: string[]) {
    return new Map(
      userIds.filter((id) => this.rows.has(id)).map((id) => {
        const { token: _t, ...state } = this.rows.get(id)!;
        return [id, state] as const;
      }),
    );
  }

  async forget(userId: string) {
    this.rows.delete(userId);
  }
}

export class InMemoryActivity implements ActivityStore {
  readonly rows: ActivityEntry[] = [];
  private seq = 0;

  async create(entries: NewActivityEntry[], now: Date) {
    for (const e of entries) {
      this.seq += 1;
      this.rows.push({ ...e, id: this.seq.toString(16).padStart(24, "0"), at: e.at ?? now });
    }
  }

  async list({ ndid, limit, before, beforeAt, actorKind, actorId }: ActivityQuery) {
    const all = [...this.rows]
      .reverse()
      .filter(
        (r) =>
          r.ndid === ndid &&
          (!before || r.id < before) &&
          (!beforeAt || r.at.getTime() < beforeAt.getTime()) &&
          (!actorKind || r.actor.kind === actorKind) &&
          (!actorId || r.actor.id === actorId),
      );
    const items = all.slice(0, limit);
    return { items, nextCursor: all.length > limit ? items.at(-1)!.id : null };
  }
}

export class RecordingMailer implements Mailer {
  readonly delivers = true;
  readonly sent: MailMessage[] = [];
  failNext = 0;

  async send(message: MailMessage) {
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new Error("451 Too many mails");
    }
    this.sent.push(message);
  }
}

export const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as never;
