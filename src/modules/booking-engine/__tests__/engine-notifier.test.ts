import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { MailMessage, Mailer } from "../../../integrations/mail/mailer.js";
import type { Logger } from "../../../shared/logger/logger.js";
import { EngineNotifier } from "../services/engine-notifier.js";
import type { HotelContext } from "../services/hotel-catalog.service.js";
import type { EnquiryRequest } from "../types/engine.types.js";

/** Records what was sent; an address in `refuse` fails like an SMTP rejection. */
class RecordingMailer implements Mailer {
  readonly delivers = true;
  sent: MailMessage[] = [];
  constructor(private readonly refuse: string[] = []) {}
  async send(message: MailMessage): Promise<void> {
    if (this.refuse.includes(message.to)) throw new Error(`550 mailbox ${message.to} unavailable`);
    this.sent.push(message);
  }
}

const logger = { info() {}, warn() {}, error() {}, debug() {} } as unknown as Logger;

const hotel = (email: string | null) =>
  ({
    setup: { details: { Footer: email ? { Email: email } : {} }, profile: {} },
    property: { ndid: "acct-1", hid: "56369483", name: "Lake Palace", contact: {}, address: "" },
  }) as unknown as HotelContext;

const enquiry = {
  type: "group",
  fullName: "Asha Rao",
  email: "asha@example.com",
  phone: "+919800000000",
  dates: "20-22 Dec",
  roomsGuests: "4 rooms",
} as EnquiryRequest;

/** the notifier sends after answering: let those promises settle */
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("EngineNotifier: the hotel's copy", () => {
  it("goes to the hotel's own address, and guest replies go to the hotel", async () => {
    const mail = new RecordingMailer();
    new EngineNotifier(mail, logger).enquiry(hotel("desk@lakepalace.in"), enquiry);
    await settle();
    const toHotel = mail.sent.find((m) => m.to === "desk@lakepalace.in");
    assert.ok(toHotel, "hotel copy sent");
    assert.equal(toHotel.replyTo, "asha@example.com");
    assert.equal(mail.sent.find((m) => m.to === "asha@example.com")?.replyTo, "desk@lakepalace.in");
    assert.ok(!mail.sent.some((m) => m.to === "support@eazotel.com"));
  });

  it("goes to Eazotel support, saying which hotel, when the hotel has no email", async () => {
    const mail = new RecordingMailer();
    new EngineNotifier(mail, logger).enquiry(hotel(null), enquiry);
    await settle();
    const support = mail.sent.find((m) => m.to === "support@eazotel.com" && m.subject.startsWith("[For Lake Palace]"));
    assert.ok(support, "support copy sent");
    assert.match(support.text, /ndid acct-1, hid 56369483/);
    assert.match(support.text, /no email address saved/);
    assert.match(support.text, /Asha Rao/, "the original email follows");
    assert.equal(
      mail.sent.find((m) => m.to === "asha@example.com")?.replyTo,
      "support@eazotel.com",
      "the guest's replies reach someone",
    );
  });

  it("goes to support when sending to the hotel fails", async () => {
    const mail = new RecordingMailer(["desk@lakepalace.in"]);
    new EngineNotifier(mail, logger, "help@eazotel.com").enquiry(hotel("desk@lakepalace.in"), enquiry);
    await settle();
    await settle();
    const support = mail.sent.find((m) => m.to === "help@eazotel.com");
    assert.ok(support, "support copy sent to the configured address");
    assert.match(support.text, /desk@lakepalace\.in\) failed/);
  });

  it("never throws when support can't be reached either", async () => {
    const mail = new RecordingMailer(["desk@lakepalace.in", "support@eazotel.com"]);
    new EngineNotifier(mail, logger).enquiry(hotel("desk@lakepalace.in"), enquiry);
    await settle();
    await settle();
    assert.deepEqual(
      mail.sent.map((m) => m.to),
      ["asha@example.com"],
    );
  });
});
