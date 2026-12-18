import mongoose from "mongoose";

/** A property's Amazon sender as gian saved it (ses_senders). */
export interface SesSenderRecord {
  hid: string;
  /** "domain": the whole domain is verified; "email": one address, verified by Amazon's link */
  kind: "domain" | "email";
  /** the domain for kind domain, the address for kind email */
  identity: string;
  fromEmail: string;
  displayName: string;
  status: string;
  /** kind email: the DKIM state of the address's domain ("SUCCESS" = the whole domain can send) */
  dkimStatus: string;
}

/** A property's own mailbox as gian saved it (sender_mailboxes); the address is its login. */
export interface MailboxSenderRecord {
  hid: string;
  email: string;
  displayName: string;
  status: string;
}

type Doc = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * gian's sending-address records (gian owns them: services/sesSender, services/senderMailbox).
 * gian reads ses_senders again within a minute (its cache), so a change here reaches the next
 * campaign without touching gian. Only the From address and name are ever written.
 */
export class CampaignSenderRepository {
  private collection(name: string) {
    return mongoose.connection.collection<Doc>(name);
  }

  async ses(ndid: string, hids: string[]): Promise<SesSenderRecord[]> {
    const rows = await this.collection("ses_senders")
      .find(
        { ndid, hid: { $in: hids } },
        { projection: { hid: 1, kind: 1, identity: 1, fromEmail: 1, displayName: 1, status: 1, dkimStatus: 1 } },
      )
      .toArray();
    return rows.map((r) => ({
      hid: String(r.hid),
      kind: r.kind === "email" ? "email" : "domain",
      identity: text(r.identity),
      fromEmail: text(r.fromEmail),
      displayName: text(r.displayName),
      status: text(r.status),
      dkimStatus: text(r.dkimStatus),
    }));
  }

  async mailboxes(ndid: string, hids: string[]): Promise<MailboxSenderRecord[]> {
    const rows = await this.collection("sender_mailboxes")
      .find({ ndid, hid: { $in: hids } }, { projection: { hid: 1, email: 1, displayName: 1, status: 1 } })
      .toArray();
    return rows.map((r) => ({
      hid: String(r.hid),
      email: text(r.email),
      displayName: text(r.displayName),
      status: text(r.status),
    }));
  }

  async setSesFrom(ndid: string, hid: string, changes: { fromEmail?: string; displayName?: string }): Promise<void> {
    await this.collection("ses_senders").updateOne({ ndid, hid }, { $set: { ...changes, updatedAt: new Date() } });
  }
}
