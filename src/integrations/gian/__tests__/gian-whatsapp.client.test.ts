import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { GianWhatsappClient } from "../gian-whatsapp.client.js";

// The OpenAI alert's WhatsApp goes out through gian's private route, with the shared token.
describe("GianWhatsappClient", () => {
  it("posts the template to gian with the internal token and returns Meta's message id", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ messageId: "wamid.1" }), { status: 200 });
    }) as unknown as typeof fetch;
    const client = new GianWhatsappClient("https://gian.example/", "t".repeat(32), fake);
    const id = await client.sendTemplate({ to: "919876543210", template: "openai_balance_low", language: "en", params: ["a", "b"] });
    assert.equal(id, "wamid.1");
    assert.equal(calls[0]!.url, "https://gian.example/api/v1/internal/whatsapp/eazotel-alert");
    assert.equal((calls[0]!.init.headers as Record<string, string>)["x-internal-token"], "t".repeat(32));
    assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), { to: "919876543210", template: "openai_balance_low", language: "en", params: ["a", "b"] });
  });

  it("gian refusing is an error with its reason", async () => {
    const fake = (async () => new Response(JSON.stringify({ error: "WhatsApp did not accept the message" }), { status: 502 })) as unknown as typeof fetch;
    const client = new GianWhatsappClient("https://gian.example", "t".repeat(32), fake);
    await assert.rejects(client.sendTemplate({ to: "1", template: "x", language: "en", params: [] }), /did not accept/);
  });

  it("is not set up without gian's URL or token", () => {
    assert.equal(GianWhatsappClient.from(undefined, "t".repeat(32)), null);
    assert.equal(GianWhatsappClient.from("https://gian.example", undefined), null);
  });
});
