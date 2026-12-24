import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deflateSync } from "node:zlib";

import type { Logger } from "../../../shared/logger/logger.js";
import { GoogleListingSearch, GoogleTypeCategory } from "../services/google-listing.js";
import { HotelLogoService } from "../services/hotel-logo.service.js";
import { LogoPlaceholder } from "../services/logo-placeholder.js";
import { PngLightness } from "../services/png-lightness.js";
import { SafeFetch } from "../services/safe-fetch.js";
import { type FoundLogo, WebsiteLogoFinder } from "../services/website-logo-finder.js";
import type { HotelLogoStore } from "../types/hotel-logo.types.js";

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined } as unknown as Logger;

const png = (width: number, height: number) => {
  const b = Buffer.alloc(40);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
};

describe("LogoPlaceholder", () => {
  it("knows the stock logos and empty values, nothing else", () => {
    for (const stock of LogoPlaceholder.STOCK) assert.equal(LogoPlaceholder.is(stock), true);
    for (const empty of [null, undefined, "", "  ", "None"]) assert.equal(LogoPlaceholder.is(empty), true);
    assert.equal(LogoPlaceholder.is("https://media.eazotel.com/website/x/1/logo.png"), false);
  });
});

describe("WebsiteLogoFinder.candidates", () => {
  const page = "https://arohapalms.com/";

  it("puts the declared logo first, then logo pictures in page order, then the touch icon", () => {
    const html = `
      <link rel="apple-touch-icon" href="/favicon/apple-touch-icon.png"/>
      <script type="application/ld+json">{"@type":"Hotel","logo":{"url":"https://cdn.site.com/brand.png"}}</script>
      <img alt="Aroha Palms" src="/_next/image/?url=%2Flogo.png&amp;w=1920&amp;q=75"/>
      <img alt="Google" src="/_next/image/?url=%2Fg-icon.png&amp;w=1920"/>
      <img alt="logo" class="x" src="/home/newf.png"/>
      <img src="/img/tripadvisor-logo.png"/>
      <img src="/img/logo.svg"/>`;
    assert.deepEqual(WebsiteLogoFinder.candidates(html, page), [
      "https://cdn.site.com/brand.png",
      "https://arohapalms.com/logo.png",
      "https://arohapalms.com/home/newf.png",
      "https://arohapalms.com/favicon/apple-touch-icon.png",
    ]);
  });

  it("reads og:logo and lazy pictures", () => {
    const html = `<meta property="og:logo" content="https://x.com/og.png"><img data-src="/l.webp" class="site-logo">`;
    assert.deepEqual(WebsiteLogoFinder.candidates(html, page), ["https://x.com/og.png", "https://arohapalms.com/l.webp"]);
  });

  it("skips a strip of numbered 'Logo 1, Logo 2 ...' pictures", () => {
    const html = [1, 2, 3, 4].map((n) => `<div class="logo"><img src="/img/animal-${n}.jpg" alt="Logo ${n}"></div>`).join("");
    assert.deepEqual(WebsiteLogoFinder.candidates(html, page), []);
  });

  it("finds nothing on a page without a logo", () => {
    assert.deepEqual(WebsiteLogoFinder.candidates("<img src='/room.jpg' alt='Deluxe room'>", page), []);
  });
});

describe("WebsiteLogoFinder.image", () => {
  it("reads PNG sizes and refuses other files", () => {
    assert.deepEqual(WebsiteLogoFinder.image(png(300, 120)), { type: "image/png", ext: "png", width: 300, height: 120 });
    assert.equal(WebsiteLogoFinder.image(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>")), null);
  });

  it("reads JPEG sizes from the frame header", () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x50, 0x01, 0x00, 0x03, 0x00, 0x00]);
    assert.deepEqual(WebsiteLogoFinder.image(jpeg), { type: "image/jpeg", ext: "jpg", width: 256, height: 80 });
  });

  it("homeUrl keeps only the site", () => {
    assert.equal(WebsiteLogoFinder.homeUrl("arohapalms.com"), "https://arohapalms.com/");
    assert.equal(WebsiteLogoFinder.homeUrl("https://a.com/rooms?utm_source=g"), "https://a.com/");
    assert.equal(WebsiteLogoFinder.homeUrl("javascript:alert(1)"), null);
  });
});

describe("SafeFetch", () => {
  const http = new SafeFetch(fetch, async (host) => (host === "inside.test" ? ["10.0.0.5"] : ["93.184.216.34"]));

  it("refuses private, local and odd addresses", async () => {
    for (const url of [
      "http://127.0.0.1/",
      "http://169.254.169.254/latest/meta-data",
      "http://[::1]/",
      "http://[::ffff:10.0.0.1]/",
      "http://localhost/",
      "http://inside.test/",
      "ftp://example.com/",
      "https://example.com:8443/",
      "https://user:pw@example.com/",
    ]) {
      assert.equal(await http.allowed(url), false, url);
    }
    assert.equal(await http.allowed("https://example.com/logo.png"), true);
  });

  it("checks every redirect again and stops at the size limit", async () => {
    const answers: Record<string, () => Response> = {
      "https://example.com/": () => new Response(null, { status: 302, headers: { location: "http://inside.test/x" } }),
      "https://example.com/big": () => new Response(Buffer.alloc(50)),
      "https://example.com/ok": () => new Response(Buffer.from("hello"), { headers: { "content-type": "text/plain" } }),
    };
    const fake = (async (url: string | URL) => answers[String(url)]?.() ?? new Response(null, { status: 404 })) as typeof fetch;
    const guarded = new SafeFetch(fake, async (host) => (host === "inside.test" ? ["10.0.0.5"] : ["93.184.216.34"]));
    const options = { maxBytes: 10, timeoutMs: 1000, accept: "*/*" };
    assert.equal(await guarded.get("https://example.com/", options), null);
    assert.equal(await guarded.get("https://example.com/big", options), null);
    assert.equal((await guarded.get("https://example.com/ok", options))?.body.toString(), "hello");
  });
});

describe("GoogleListingSearch.pick and GoogleTypeCategory", () => {
  const aroha = { title: "Aroha Palms Mandrem - Luxury Villas and Resort", address: "Mandrem, Goa 403527, India", website: "https://arohapalms.com/", types: ["Villa", "Resort hotel"] };

  it("takes the listing with the same name and city", () => {
    assert.equal(GoogleListingSearch.pick([aroha], "Aroha Palms", "Mandrem"), aroha);
    assert.equal(GoogleListingSearch.pick([aroha], "Aroha Palms", "Jaipur"), null);
    assert.equal(GoogleListingSearch.pick([aroha], "Sunrise Hotel", "Mandrem"), null);
    assert.equal(GoogleListingSearch.pick([aroha], "Hotel", null), null);
    // one telling word: the rest of the name must match too
    assert.equal(GoogleListingSearch.pick([{ ...aroha, title: "Hotel Umaid Villa Udaipur", address: "Udaipur" }], "Umaid Palace", "Udaipur"), null);
    assert.ok(GoogleListingSearch.pick([{ ...aroha, title: "The Acacia Hotel Goa", address: "Morjim, Goa" }], "Acacia", "Morjim"));
    // only common words in the name: never sure enough
    assert.equal(GoogleListingSearch.pick([{ ...aroha, title: "Grand Hotel", address: "Kabul" }], "Grand Hotel", "Kabul"), null);
  });

  it("maps Google's primary type to a category code", () => {
    assert.equal(GoogleTypeCategory.codeOf(aroha.types), "villa");
    assert.equal(GoogleTypeCategory.codeOf(["Hotel", "Resort hotel"]), "hotel");
    assert.equal(GoogleTypeCategory.codeOf(["Boutique hotel"]), "boutique_stay");
    assert.equal(GoogleTypeCategory.codeOf(["Restaurant"]), null);
  });

  it("drops utm tracking from the website", () => {
    assert.equal(GoogleListingSearch.cleanWebsite("https://a.com/?utm_source=gmb&x=1"), "https://a.com/?x=1");
  });
});

describe("HotelLogoService", () => {
  const logo: FoundLogo = { sourceUrl: "https://a.com/logo.png", body: png(200, 80), type: "image/png", ext: "png", width: 200, height: 80 };

  const make = (current: string | null | undefined, found: FoundLogo | null = logo) => {
    const writes: string[] = [];
    const puts: string[] = [];
    const store: HotelLogoStore = {
      current: async () => current,
      replacePlaceholder: async (_n, _h, url) => {
        writes.push(url);
        return { website: 1, engine: 2 };
      },
    };
    const uploader = { putObject: async (key: string) => void puts.push(key), objectUrl: (key: string) => `https://s3/${key}` };
    const service = new HotelLogoService({ find: async () => found }, store, uploader, "https://media.eazotel.com", silent);
    return { service, writes, puts };
  };

  it("copies the logo to the media bucket and saves it over the placeholder", async () => {
    const { service, writes, puts } = make(LogoPlaceholder.STOCK[0]);
    const result = await service.fillFromWebsite("nd1", "70816004", "arohapalms.com");
    assert.equal(result.outcome, "saved");
    assert.match(puts[0] ?? "", /^website\/nd1\/70816004\/logo-[0-9a-f-]+\.png$/);
    assert.equal(writes[0], `https://media.eazotel.com/${puts[0]}`);
  });

  it("never touches a logo the hotel chose, writes nothing in a dry run, leaves it when none is found", async () => {
    const own = make("https://media.eazotel.com/website/own.png");
    assert.equal((await own.service.fillFromWebsite("nd1", "1", "a.com")).outcome, "has_logo");
    assert.equal(own.writes.length, 0);

    const dry = make(null);
    assert.equal((await dry.service.fillFromWebsite("nd1", "1", "a.com", { dryRun: true })).outcome, "found");
    assert.equal(dry.writes.length + dry.puts.length, 0);

    const none = make("None", null);
    assert.equal((await none.service.fillFromWebsite("nd1", "1", "a.com")).outcome, "not_found");
    assert.equal(none.writes.length, 0);
  });
});

/** a real 8-bit RGBA PNG: the left half clear, the right half this colour */
const rgbaPng = (rgb: [number, number, number], size = 8) => {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    return Buffer.concat([head, data, Buffer.alloc(4)]); // the reader skips the CRC
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rows: number[] = [];
  for (let y = 0; y < size; y++) {
    rows.push(0);
    for (let x = 0; x < size; x++) rows.push(...rgb, x < size / 2 ? 0 : 255);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.from(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

describe("PngLightness", () => {
  it("tells a white logo on a clear background from a dark one", () => {
    assert.equal(PngLightness.isLightOnClear(rgbaPng([250, 250, 250])), true);
    assert.equal(PngLightness.isLightOnClear(rgbaPng([20, 40, 90])), false);
    assert.equal(PngLightness.isLightOnClear(Buffer.from("not a png")), false);
  });
});
