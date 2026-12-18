import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";

import { App } from "../../../app.js";
import { EventBus } from "../../../shared/events/event-bus.js";
import { AuthModule } from "../../auth/auth.module.js";
import { LegacyTokenService } from "../../auth/services/legacy-token.service.js";
import {
  FakeGoogle,
  FakeMailbox,
  InMemoryCredentials,
  InMemoryRefreshTokens,
  InMemoryUsers,
  testConfig,
} from "../../auth/__tests__/fakes.js";
import { BillingModule } from "../billing.module.js";
import {
  FakeAiWallets,
  FakeBillingMailbox,
  FakeGateway,
  InMemoryBillingDetails,
  InMemoryCatalogue,
  InMemoryInvoices,
  InMemoryOffers,
  InMemoryPayments,
  InMemorySubscriptionBilling,
  KEY_SECRET,
  sign,
  silentLogger,
  testHotel,
  TestBillingPort,
  WEBHOOK_SECRET,
} from "./fakes.js";
import { TEST_ZOHO_WEBHOOK_TOKEN } from "./zoho-fakes.js";

// AI credit recharges over HTTP: the real App + AuthModule + BillingModule, Razorpay and the
// wallet as fakes. The wallet fake keys purchases by order like gian's ledger does.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();

const GROWTH = "64b000000000000000000002";

describe("AI credit checkout", () => {
  let base: string;
  let close: () => void;
  let ownerToken: string;
  let memberToken: string;
  let ndid: string;
  const users = new InMemoryUsers();
  const subscriptions = new InMemorySubscriptionBilling();
  const payments = new InMemoryPayments();
  const gateway = new FakeGateway();
  const mailbox = new FakeBillingMailbox();
  const invoices = new InMemoryInvoices();
  const wallets = new FakeAiWallets();

  const call = (method: string, path: string, token: string | null, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(base + path, {
      method,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
  const start = async (packageId = GROWTH, extra: Record<string, unknown> = {}) =>
    call("POST", "/api/v1/billing/ai-credits/checkout", ownerToken, { packageId, ...extra });
  const confirm = (orderId: string, paymentId = `pay_${orderId}`, token = ownerToken) =>
    call("POST", "/api/v1/billing/ai-credits/confirm", token, {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: sign(KEY_SECRET, `${orderId}|${paymentId}`),
    });
  const webhook = (body: unknown) => {
    const raw = JSON.stringify(body);
    return call("POST", "/api/v1/billing/webhooks/razorpay", null, raw, { "x-razorpay-signature": sign(WEBHOOK_SECRET, raw) });
  };

  before(async () => {
    const config = testConfig();
    const owner = users.add({ email: "owner@hotel.test", isAdmin: true });
    ndid = owner.ndid!;
    users.add({ email: "frontdesk@hotel.test", isAdmin: false, ndid });
    subscriptions.addTrial(ndid, 5);
    const auth = new AuthModule({
      config: config.auth,
      logger: silentLogger,
      events: new EventBus(silentLogger),
      users,
      mailer: new FakeMailbox(),
      overrides: { credentials: new InMemoryCredentials(), refreshTokens: new InMemoryRefreshTokens(), google: new FakeGoogle() },
    });
    const billing = new BillingModule({
      logger: silentLogger,
      mailer: mailbox,
      razorpay: {},
      auth: auth.authenticate,
      subscriptions,
      afterActivation: async () => {},
      recipients: async () => ({ to: ["owner@hotel.test"], hotelName: "Hotel Test" }),
      hotel: testHotel,
      aiCredits: wallets,
      overrides: {
        catalogue: new InMemoryCatalogue(),
        offers: new InMemoryOffers(),
        payments,
        gateway,
        invoices,
        billingDetails: new InMemoryBillingDetails(),
      },
    });
    const server = new App({ config: config.app, logger: silentLogger, modules: [auth, billing] }).express.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
    const legacy = new LegacyTokenService(config.auth);
    ownerToken = await legacy.sign("owner@hotel.test");
    memberToken = await legacy.sign("frontdesk@hotel.test");
  });
  after(() => close());

  it("lists active packages only, cheapest first, with 18% GST added", async () => {
    const body = await json(await call("GET", "/api/v1/billing/ai-credits", ownerToken));
    assert.deepEqual(
      body.data.packages.map((p: { name: string }) => p.name),
      ["Starter", "Growth"],
    );
    const growth = body.data.packages[1];
    assert.equal(growth.pricePaise, 199_900);
    assert.equal(growth.gstPaise, 35_982);
    assert.equal(growth.totalPaise, 235_882);
    assert.equal(body.data.gstPercent, 18);
    // shown as tokens and WhatsApp replies (display only; the wallet gets ₹12,000)
    assert.deepEqual([growth.credits, growth.tokens, growth.replies], [12_000, 1_200_000_000, 24_000]);
    assert.deepEqual([body.data.tokensPerRupee, body.data.replyPrice], [100_000, 0.5]);
    assert.equal(body.data.canPay, true);
    assert.equal(body.data.paymentsReady, true);
  });

  it("refuses a team member who isn't an account admin", async () => {
    const res = await call("POST", "/api/v1/billing/ai-credits/checkout", memberToken, { packageId: GROWTH });
    assert.equal(res.status, 403);
    assert.equal((await json(res)).error.code, "BILLING_OWNER_ONLY");
  });

  it("refuses an inactive package and a stale total", async () => {
    const inactive = await start("64b000000000000000000003");
    assert.equal(inactive.status, 400);
    assert.equal((await json(inactive)).error.code, "AI_CREDIT_PACKAGE_NOT_AVAILABLE");
    const stale = await start(GROWTH, { expectedTotalPaise: 199_900 });
    assert.equal(stale.status, 409);
    assert.equal((await json(stale)).error.code, "PRICE_CHANGED");
  });

  it("charges price + GST, credits once on confirm, issues an invoice and emails a receipt", async () => {
    const started = await json(await start(GROWTH, { expectedTotalPaise: 235_882 }));
    assert.equal(started.data.status, "pending");
    assert.equal(started.data.amountPaise, 235_882);
    const orderId = started.data.orderId as string;
    const row = await payments.findByOrderId(orderId);
    assert.equal(row?.kind, "ai_credits");
    assert.equal(row?.aiCredits?.credits, 12_000);

    const first = await json(await confirm(orderId));
    assert.equal(first.data.credited, true);
    assert.equal(first.data.balance, 12_000);
    // the browser retries: nothing more is added
    await confirm(orderId);
    assert.equal(wallets.balances.get(ndid), 12_000);

    const invoice = await invoices.byOrderId(orderId);
    assert.ok(invoice, "a GST invoice is issued");
    assert.equal(invoice.totalPaise, 235_882);
    assert.match(invoice.lines[0]!.description, /AI credits: Growth package \(12,000 credits\)/);
    const receipt = mailbox.sent.find((m) => m.subject.includes("AI credits"));
    assert.ok(receipt?.attachments?.length, "the receipt carries the invoice PDF");
  });

  it("a plan confirm can't be used on an AI credit order", async () => {
    const orderId = (await json(await start())).data.orderId as string;
    const paymentId = `pay_${orderId}`;
    const res = await call("POST", "/api/v1/billing/checkout/confirm", ownerToken, {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: sign(KEY_SECRET, `${orderId}|${paymentId}`),
    });
    assert.equal(res.status, 404);
  });

  it("credits a payment the browser never confirmed when Razorpay's webhook arrives, once", async () => {
    const before = wallets.balances.get(ndid) ?? 0;
    const orderId = (await json(await start("64b000000000000000000001"))).data.orderId as string;
    const event = {
      event: "payment.captured",
      payload: { payment: { entity: { id: `pay_w_${orderId}`, order_id: orderId, amount: 58_882, method: "upi" } } },
    };
    assert.equal((await webhook(event)).status, 200);
    assert.equal((await webhook(event)).status, 200);
    assert.equal(wallets.balances.get(ndid), before + 2500);
    const row = await payments.findByOrderId(orderId);
    assert.equal(row?.status, "SUCCESS");
    assert.ok(row?.appliedAt);
  });

  it("an AI credit payment never counts as a plan payment", async () => {
    assert.equal(await payments.hasPaid(ndid), false);
    assert.equal(await payments.lastSuccessful(ndid), null);
  });

  it("refuses a suspended wallet", async () => {
    wallets.suspended.add(ndid);
    const res = await start();
    assert.equal(res.status, 403);
    assert.equal((await json(res)).error.code, "AI_WALLET_SUSPENDED");
    wallets.suspended.delete(ndid);
  });
});

describe("AI credit checkout through Zoho Books", () => {
  const owner = { ndid: "hotel-1", email: "owner@hotel.test", isAdmin: true, staffEmail: null };
  let t: ReturnType<typeof TestBillingPort.create>;
  let wallets: FakeAiWallets;

  beforeEach(async () => {
    wallets = new FakeAiWallets();
    t = TestBillingPort.create(undefined, wallets);
    t.subscriptions.addTrial(owner.ndid, 5);
    const url = await t.port.zoho.connection.startConnect("boss@eazotel.com");
    await t.port.zoho.connection.finishConnect("good-code", new URL(url).searchParams.get("state")!, undefined);
    await t.port.zoho.connection.setTax("tax-18");
  });

  it("follows the admin's switch: Razorpay not set up and Zoho off = payments not ready", async () => {
    const view = await t.port.aiCredits.view(owner);
    assert.equal(view.paymentProvider, "razorpay");
    assert.equal(view.paymentsReady, false);
    await assert.rejects(t.port.aiCredits.start(owner, { packageId: GROWTH }), { code: "BILLING_NOT_CONFIGURED" });
  });

  it("with Zoho on, makes a Zoho invoice at price + GST and adds the credits once Zoho says paid, once", async () => {
    await t.port.zoho.connection.setProvider("zoho", "boss@eazotel.com");
    const view = await t.port.aiCredits.view(owner);
    assert.equal(view.paymentProvider, "zoho");
    assert.equal(view.paymentsReady, true);

    const start = await t.port.aiCredits.start(owner, { packageId: GROWTH, expectedTotalPaise: 235_882 });
    assert.equal(start.status, "invoice");
    if (start.status !== "invoice") return;
    assert.match(start.orderId, /^zinv_/);
    const [made] = t.zoho.created;
    assert.equal(made!.referenceNumber, start.orderId);
    assert.equal(made!.lineItems.length, 1);
    assert.equal(made!.lineItems[0]!.rate, 1999, "the package price before GST; Zoho adds the GST");
    assert.equal(made!.lineItems[0]!.taxId, "tax-18");
    assert.equal((await t.payments.findByOrderId(start.orderId))?.kind, "ai_credits");
    assert.equal(wallets.balances.get(owner.ndid), undefined, "nothing added before it's paid");

    t.zoho.pay(start.invoiceId);
    await t.port.zoho.sync.handleWebhook(TEST_ZOHO_WEBHOOK_TOKEN, { invoice_id: start.invoiceId });
    await t.port.zoho.sync.handleWebhook(TEST_ZOHO_WEBHOOK_TOKEN, { invoice_id: start.invoiceId });
    assert.equal(wallets.balances.get(owner.ndid), 12_000);
    assert.equal(t.activated.length, 0, "no plan was touched");
    const payment = await t.payments.findByOrderId(start.orderId);
    assert.equal(payment?.status, "SUCCESS");
    assert.equal(payment?.method, "zoho");
    assert.equal(await t.invoiceStore.byOrderId(start.orderId), null, "Zoho's invoice is the GST invoice");
  });
});
