import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MemoryChatbotLookSource } from "../repositories/chatbot-look.repository.js";
import { AgentProfileService, ChatbotLook } from "../services/agent-profile.service.js";
import { silentLogger } from "./fakes.js";

// The hotel's chatbot look for the booking engine's chat: checked values, readable colours,
// availability, and a cache that never holds too much or hides a database failure for long.

const SAVED = {
  bot_name: "  Sparv Assistant ",
  description: "Ask about rooms and offers",
  avatar_url: "https://media.eazotel.com/bot.png",
  welcome_message: "<p>Hello &amp; welcome!<br>How can we help?</p>",
  contact: "+91 98765 43210",
  email: "stay@sparv.test",
  show_eazotel_branding: true,
  // a hotel really saved black text on dark red
  theme: { bg_color: "#730000", text_color: "#000000", button_color: "#730000", button_text_color: "#ffffff" },
};

describe("ChatbotLook", () => {
  it("keeps the hotel's details and fixes text that can't be read on its colour", () => {
    const p = ChatbotLook.from(SAVED, true);
    assert.equal(p.available, true);
    assert.equal(p.botName, "Sparv Assistant");
    assert.equal(p.avatarUrl, "https://media.eazotel.com/bot.png");
    assert.equal(p.welcomeMessage, "Hello & welcome! How can we help?");
    assert.deepEqual(p.contact, { phone: "+919876543210", email: "stay@sparv.test" });
    assert.equal(p.showBranding, true);
    assert.deepEqual(p.theme, { primary: "#730000", onPrimary: "#ffffff", accent: "#730000", onAccent: "#ffffff" });
  });

  it("reads flat colours of older bots, short hex, and falls back to the theme colour for buttons", () => {
    const p = ChatbotLook.from({ bg_color: "#FC0", text_color: "#000" }, false);
    assert.deepEqual(p.theme, { primary: "#ffcc00", onPrimary: "#000000", accent: "#ffcc00", onAccent: "#111827" });
    assert.equal(p.available, false);
  });

  it("drops anything unsafe or broken: no theme without a valid colour, http or script links, bad contacts", () => {
    const p = ChatbotLook.from(
      {
        theme: { bg_color: "red; background:url(x)" },
        avatar_url: "javascript:alert(1)",
        logo: { url: "http://insecure.test/logo.png" },
        contact: "call us",
        email: "not-an-email",
        show_eazotel_branding: "false",
      },
      true,
    );
    assert.equal(p.theme, null);
    assert.equal(p.avatarUrl, null);
    assert.deepEqual(p.contact, { phone: null, email: null });
    assert.equal(p.showBranding, false);
  });

  it("uses the logo when there is no avatar, and caps long text", () => {
    const p = ChatbotLook.from({ logo: { url: "https://cdn.test/logo.png" }, bot_name: "x".repeat(300) }, true);
    assert.equal(p.avatarUrl, "https://cdn.test/logo.png");
    assert.equal(p.botName?.length, 80);
  });

  it("no saved bot: empty look, availability still answered", () => {
    assert.deepEqual(ChatbotLook.from(null, true), ChatbotLook.empty(true));
  });

  it("contrast follows WCAG", () => {
    assert.equal(Math.round(ChatbotLook.contrast("#ffffff", "#000000")), 21);
    assert.equal(ChatbotLook.readable("#ffffff", "#ffffff"), "#111827");
  });
});

describe("AgentProfileService", () => {
  const make = (over: { ready?: boolean; enabled?: boolean } = {}) => {
    const source = new MemoryChatbotLookSource({ "acct-1|56369483": SAVED });
    let clock = 0;
    let switches = 0;
    const service = new AgentProfileService({
      source,
      agentReady: over.ready ?? true,
      chatbotEnabled: async () => {
        switches += 1;
        return over.enabled ?? true;
      },
      logger: silentLogger,
      now: () => clock,
    });
    return { source, service, tick: (ms: number) => (clock += ms), switches: () => switches };
  };

  it("available only when the AI is ready and staff haven't switched the chatbot off", async () => {
    assert.equal((await make().service.get("acct-1", "56369483")).available, true);
    assert.equal((await make({ enabled: false }).service.get("acct-1", "56369483")).available, false);
    const notReady = make({ ready: false });
    assert.equal((await notReady.service.get("acct-1", "56369483")).available, false);
    assert.equal(notReady.switches(), 0, "no switch lookup when the AI can't answer anyway");
  });

  it("reads the database once per property per 2 minutes", async () => {
    const { source, service, tick } = make();
    await service.get("acct-1", "56369483");
    await service.get("acct-1", "56369483");
    assert.equal(source.calls, 1);
    tick(2 * 60_000 + 1);
    await service.get("acct-1", "56369483");
    assert.equal(source.calls, 2);
  });

  it("a database failure answers 'not available' for a short while, then tries again", async () => {
    const { source, service, tick } = make();
    source.fail = true;
    const p = await service.get("acct-1", "56369483");
    assert.equal(p.available, false);
    assert.equal(p.theme, null);
    source.fail = false;
    tick(21_000);
    assert.equal((await service.get("acct-1", "56369483")).available, true);
  });

  it("keeps at most 1000 properties in memory", async () => {
    const { source, service } = make();
    for (let i = 0; i < 1001; i++) await service.get("acct-1", `h${i}`);
    const before = source.calls;
    await service.get("acct-1", "h0"); // the oldest was dropped
    assert.equal(source.calls, before + 1);
    await service.get("acct-1", "h1000"); // the newest is still there
    assert.equal(source.calls, before + 1);
  });
});
