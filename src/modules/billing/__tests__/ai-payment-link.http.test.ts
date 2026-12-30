import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";

import { App } from "../../../app.js";
import { EventBus } from "../../../shared/events/event-bus.js";
import { AuthModule } from "../../auth/auth.module.js";
import {
  FakeGoogle,
  FakeMailbox,
  InMemoryCredentials,
  InMemoryRefreshTokens,
  InMemoryUsers,
  testConfig,
} from "../../auth/__tests__/fakes.js";
import { BillingModule } from "../billing.module.js";
import type { AiPaymentLinkService } from "../services/ai-payment-link.service.js";
import {
  FakeAiWallets,
  FakeBillingMailbox,
  FakeGateway,
  FakeLinkGateway,
  InMemoryBillingDetails,
  InMemoryCatalogue,
  InMemoryInvoices,
  InMemoryOffers,
  InMemoryPaymentLinks,
  InMemoryPayments,
  InMemorySubscriptionBilling,
  RecordingLinkWhatsapp,
  sign,
  silentLogger,
  testHotel,
  WEBHOOK_SECRET,
} from "./fakes.js";

// AI wallet payment links: staff make one (package or any amount, + GST), send it by email or
// WhatsApp, and Razorpay's payment_link.paid webhook (or a check) adds the credits once, with
// the GST invoice and the receipt, like a dashboard recharge.

const GROWTH = "64b000000000000000000002";
const NDID = "hotel-1";

describe("AI wallet payment links", () => {
  let base: string;
  let close: () => void;
  let links: AiPaymentLinkService;
  const payments = new InMemoryPayments();
  const linkGateway = new FakeLinkGateway();
  const store = new InMemoryPaymentLinks();
  const mailbox = new FakeBillingMailbox();
  const whatsapp = new RecordingLinkWhatsapp();
  const invoices = new InMemoryInvoices();
  const wallets = new FakeAiWallets();

  const webhook = (body: unknown) => {
    const raw = JSON.stringify(body);
    return fetch(`${base}/api/v1/billing/webhooks/razorpay`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-razorpay-signature": sign(WEBHOOK_SECRET, raw) },
      body: raw,
    });
  };
  const paidEvent = (linkId: string, paymentId = `pay_${linkId}`) => ({
    event: "payment_link.paid",
    payload: {
      payment_link: { entity: { id: linkId, status: "paid" } },
      payment: { entity: { id: paymentId, order_id: `order_rzp_${linkId}`, amount: 1, method: "upi" } },
    },
  });

  before(async () => {
    const config = testConfig();
    const auth = new AuthModule({
      config: config.auth,
      logger: silentLogger,
      events: new EventBus(silentLogger),
      users: new InMemoryUsers(),
      mailer: new FakeMailbox(),
      overrides: { credentials: new InMemoryCredentials(), refreshTokens: new InMemoryRefreshTokens(), google: new FakeGoogle() },
    });
    const billing = new BillingModule({
      logger: silentLogger,
      mailer: mailbox,
      razorpay: {},
      auth: auth.authenticate,
      subscriptions: new InMemorySubscriptionBilling(),
      afterActivation: async () => {},
      recipients: async () => ({ to: ["owner@hotel.test"], hotelName: "Hotel Test" }),
      hotel: testHotel,
      aiCredits: wallets,
      whatsapp,
      overrides: {
        catalogue: new InMemoryCatalogue(),
        offers: new InMemoryOffers(),
        payments,
        gateway: new FakeGateway(),
        linkGateway,
        paymentLinks: store,
        invoices,
        billingDetails: new InMemoryBillingDetails(),
      },
    });
    links = billing.port.paymentLinks;
    const server = new App({ config: config.app, logger: silentLogger, modules: [auth, billing] }).express.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });
  after(() => close());
  beforeEach(() => {
    mailbox.sent.length = 0;
    whatsapp.sent.length = 0;
    whatsapp.fail = false;
  });

  it("a package link: priced on the server with GST, a payments row with the link as order", async () => {
    const link = await links.create({ ndid: NDID, packageId: GROWTH, expiresInDays: 7, by: "staff@eazotel.com" });
    assert.equal(link.packageName, "Growth");
    assert.deepEqual([link.credits, link.taxablePaise, link.gstPaise, link.totalPaise], [12_000, 199_900, 35_982, 235_882]);
    assert.match(link.url, /^https:\/\/rzp\.io\//);
    assert.equal(linkGateway.links.get(link.linkId)!.amountPaise, 235_882);
    assert.equal(linkGateway.links.get(link.linkId)!.notes.purpose, "ai_credits");
    const payment = await payments.findByOrderId(link.linkId);
    assert.equal(payment?.kind, "ai_credits");
    assert.equal(payment?.source, "gian-new");
    assert.equal(payment?.aiCredits?.credits, 12_000);
  });

  it("a custom amount adds the same ₹ as credits", async () => {
    const link = await links.create({ ndid: NDID, amount: 10_000, expiresInDays: 3, by: "staff@eazotel.com" });
    assert.equal(link.packageId, null);
    assert.equal(link.credits, 10_000);
    assert.equal(link.totalPaise, 1_180_000);
  });

  it("sends by email and WhatsApp, and records every send, failed ones too", async () => {
    const link = await links.create({ ndid: NDID, packageId: GROWTH, expiresInDays: 7, by: "staff@eazotel.com" });
    const mail = await links.send(link.id, "email", ["desk@hotel.test"], "staff@eazotel.com");
    assert.deepEqual(mail.map((r) => r.ok), [true]);
    assert.match(String(mailbox.sent[0]!.text), new RegExp(link.url.replace(/[.\/]/g, "\\$&")));
    assert.match(String(mailbox.sent[0]!.subject), /₹2,358\.82/);

    const wa = await links.send(link.id, "whatsapp", ["+91 98000 00000"], "staff@eazotel.com");
    assert.deepEqual(wa.map((r) => r.ok), [true]);
    assert.equal(whatsapp.sent[0]!.template, "ai_credit_payment_link");
    assert.equal(whatsapp.sent[0]!.to, "919800000000");
    assert.equal(whatsapp.sent[0]!.params[3], link.url);

    whatsapp.fail = true;
    const failed = await links.send(link.id, "whatsapp", ["+91 98000 00001"], "staff@eazotel.com");
    assert.equal(failed[0]!.ok, false);
    assert.match(String(failed[0]!.error), /Template name/);
    assert.equal((await links.get(link.id)).sends.length, 3);
  });

  it("payment_link.paid adds the credits once, with a receipt; a repeat changes nothing", async () => {
    const link = await links.create({ ndid: "hotel-paid", packageId: GROWTH, expiresInDays: 7, by: "staff@eazotel.com" });
    assert.equal((await webhook(paidEvent(link.linkId))).status, 200);
    assert.equal(wallets.balances.get("hotel-paid"), 12_000);
    assert.equal((await links.get(link.id)).status, "paid");
    assert.ok(mailbox.sent.some((m) => /Payment received/.test(String(m.subject))));
    await webhook(paidEvent(link.linkId));
    assert.equal(wallets.balances.get("hotel-paid"), 12_000);
    await assert.rejects(links.send(link.id, "email", ["a@b.test"], "x"), /paid/);
  });

  it("a missed webhook: Check payment asks Razorpay and credits it", async () => {
    const link = await links.create({ ndid: "hotel-check", amount: 500, expiresInDays: 7, by: "staff@eazotel.com" });
    assert.equal((await links.refresh(link.id)).status, "created");
    linkGateway.pay(link.linkId);
    assert.equal((await links.refresh(link.id)).status, "paid");
    assert.equal(wallets.balances.get("hotel-check"), 500);
  });

  it("cancel closes an open link; a link paid meanwhile is credited instead", async () => {
    const open = await links.create({ ndid: NDID, amount: 100, expiresInDays: 7, by: "staff@eazotel.com" });
    assert.equal((await links.cancel(open.id)).status, "cancelled");
    assert.equal((await payments.findByOrderId(open.linkId))?.status, "FAILED");

    const raced = await links.create({ ndid: "hotel-race", amount: 200, expiresInDays: 7, by: "staff@eazotel.com" });
    linkGateway.pay(raced.linkId);
    assert.equal((await links.cancel(raced.id)).status, "paid");
    assert.equal(wallets.balances.get("hotel-race"), 200);
  });

  it("refuses a suspended wallet and a package that isn't on sale", async () => {
    wallets.suspended.add("hotel-off");
    await assert.rejects(links.create({ ndid: "hotel-off", amount: 100, expiresInDays: 7, by: "x" }), /suspended/);
    await assert.rejects(
      links.create({ ndid: NDID, packageId: "64b000000000000000000003", expiresInDays: 7, by: "x" }),
      /not available/,
    );
  });
});
