import type { SafeFetch } from "./safe-fetch.js";

export interface FoundLogo {
  /** where the picture was found (the hotel's own site) */
  sourceUrl: string;
  body: Buffer;
  type: "image/png" | "image/jpeg" | "image/webp";
  ext: "png" | "jpg" | "webp";
  width: number;
  height: number;
}

/** Pictures that sit next to a logo on hotel sites but are someone else's (OTAs, payment, social). */
const OTHER_BRANDS = /google|facebook|instagram|twitter|youtube|linkedin|whatsapp|tripadvisor|booking\.com|airbnb|expedia|makemytrip|goibibo|agoda|trivago|visa|mastercard|paytm|razorpay|upi|g-icon|play-?store|app-?store|award|badge|certificate/i;

/**
 * Finds a hotel's logo on its own website: the logo the site declares for search engines
 * (schema.org `logo`, `og:logo`), else the first picture named or described as a logo, else
 * its home-screen icon (apple-touch-icon). Only PNG, JPEG or WebP pictures of at least 64 px a
 * side count (no SVG: it can carry scripts, and no tiny favicons). Nothing found: null.
 */
export class WebsiteLogoFinder {
  static readonly MIN_SIDE = 64;
  private static readonly MAX_HTML_BYTES = 3 * 1_048_576;
  private static readonly MAX_IMAGE_BYTES = 2 * 1_048_576;
  private static readonly MAX_TRIES = 6;

  constructor(
    private readonly http: SafeFetch,
    private readonly timeoutMs = 10_000,
  ) {}

  async find(website: string): Promise<FoundLogo | null> {
    const home = WebsiteLogoFinder.homeUrl(website);
    if (!home) return null;
    const page = await this.http.get(home, {
      maxBytes: WebsiteLogoFinder.MAX_HTML_BYTES,
      timeoutMs: this.timeoutMs,
      accept: "text/html,application/xhtml+xml",
    });
    if (!page) return null;
    const html = page.body.toString("utf8");
    for (const candidate of WebsiteLogoFinder.candidates(html, page.url).slice(0, WebsiteLogoFinder.MAX_TRIES)) {
      const file = await this.http.get(candidate, {
        maxBytes: WebsiteLogoFinder.MAX_IMAGE_BYTES,
        timeoutMs: this.timeoutMs,
        accept: "image/png,image/jpeg,image/webp",
      });
      if (!file) continue;
      const image = WebsiteLogoFinder.image(file.body);
      if (!image || image.width < WebsiteLogoFinder.MIN_SIDE || image.height < WebsiteLogoFinder.MIN_SIDE) continue;
      return { sourceUrl: file.url, body: file.body, ...image };
    }
    return null;
  }

  /** "arohapalms.com" or "https://arohapalms.com/rooms?utm=x" → its https home page */
  static homeUrl(website: string): string | null {
    const text = website.trim();
    if (!text) return null;
    try {
      const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
      if (url.protocol !== "https:" && url.protocol !== "http:") return null;
      return `${url.protocol}//${url.host}/`;
    } catch {
      return null;
    }
  }

  /** the picture addresses worth trying, best first, without duplicates */
  static candidates(html: string, pageUrl: string): string[] {
    const found: string[] = [];
    const add = (raw: string | undefined | null) => {
      const url = WebsiteLogoFinder.absolute(raw, pageUrl);
      if (url && !found.includes(url) && !/\.svg(\?|#|$)/i.test(url) && !/^data:/i.test(url)) found.push(url);
    };

    // 1. what the site tells search engines
    for (const block of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
      for (const logo of WebsiteLogoFinder.jsonLdLogos(block[1] ?? "")) add(logo);
    }
    for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
      const attrs = WebsiteLogoFinder.attributes(tag[0]);
      if (/^og:logo$/i.test(attrs.property ?? attrs.name ?? "")) add(attrs.content);
    }

    // 2. pictures whose file is named logo, then pictures only described as one, in page order
    //    (the header comes first). A strip of several "Logo 1, Logo 2 ..." is partners or photos.
    const named: string[] = [];
    const described: string[] = [];
    for (const tag of html.matchAll(/<img\b[^>]*>/gi)) {
      const attrs = WebsiteLogoFinder.attributes(tag[0]);
      const src = attrs.src || attrs["data-src"] || attrs["data-lazy-src"] || WebsiteLogoFinder.firstSrcset(attrs.srcset ?? attrs.srcSet);
      const real = WebsiteLogoFinder.unwrap(src ?? "");
      if (!real || OTHER_BRANDS.test(`${real} ${attrs.alt ?? ""}`)) continue;
      const file = real.split(/[?#]/)[0]?.split("/").pop() ?? "";
      if (/logo/i.test(file)) named.push(real);
      else if (/logo/i.test([attrs.alt, attrs.class, attrs.id, attrs.title].filter(Boolean).join(" ")) && !/logo\s*\d/i.test(attrs.alt ?? "")) {
        described.push(real);
      }
    }
    named.forEach(add);
    if (new Set(described).size < 3) described.forEach(add);

    // 3. the home-screen icon (square, usually 180 px)
    for (const tag of html.matchAll(/<link\b[^>]*>/gi)) {
      const attrs = WebsiteLogoFinder.attributes(tag[0]);
      if (/apple-touch-icon/i.test(attrs.rel ?? "")) add(attrs.href);
    }
    return found;
  }

  /** the type and size of a PNG, JPEG or WebP, read from its first bytes; null for anything else */
  static image(b: Buffer): Pick<FoundLogo, "type" | "ext" | "width" | "height"> | null {
    if (b.length > 24 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      return { type: "image/png", ext: "png", width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    }
    if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
      // walk the markers to the frame header (SOF0..SOF15, not DHT/JPG/DAC)
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) return null;
        const marker = b[i + 1] ?? 0;
        const length = b.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { type: "image/jpeg", ext: "jpg", width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
        }
        i += 2 + length;
      }
      return null;
    }
    if (b.length > 30 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
      const chunk = b.toString("ascii", 12, 16);
      if (chunk === "VP8X") return { type: "image/webp", ext: "webp", width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
      if (chunk === "VP8 ") return { type: "image/webp", ext: "webp", width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
      if (chunk === "VP8L") {
        const bits = b.readUInt32LE(21);
        return { type: "image/webp", ext: "webp", width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
    }
    return null;
  }

  /** Next.js serves pictures as /_next/image?url=/logo.png&w=1920: the original file is steadier */
  static unwrap(src: string): string {
    const match = /[?&]url=([^&]+)/.exec(src);
    if (match && /\/_next\/image|\/_vercel\/image/.test(src)) {
      try {
        return decodeURIComponent(match[1] ?? "");
      } catch {
        return src;
      }
    }
    return src;
  }

  private static absolute(raw: string | undefined | null, base: string): string | null {
    const text = WebsiteLogoFinder.decode((raw ?? "").trim());
    if (!text) return null;
    try {
      const url = new URL(text, base);
      return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
    } catch {
      return null;
    }
  }

  private static firstSrcset(srcset: string | undefined): string | undefined {
    return srcset?.split(",")[0]?.trim().split(/\s+/)[0];
  }

  private static jsonLdLogos(json: string): string[] {
    const out: string[] = [];
    const walk = (node: unknown, depth: number) => {
      if (!node || typeof node !== "object" || depth > 6) return;
      if (Array.isArray(node)) return node.forEach((n) => walk(n, depth + 1));
      const record = node as Record<string, unknown>;
      const logo = record.logo;
      const url = logo && typeof logo === "object" ? (logo as Record<string, unknown>).url : logo;
      if (typeof url === "string") out.push(url);
      for (const value of Object.values(record)) if (typeof value === "object") walk(value, depth + 1);
    };
    try {
      walk(JSON.parse(json) as unknown, 0);
    } catch {
      // a broken block is skipped
    }
    return out;
  }

  /** a tag's attributes, names as written (srcSet and srcset both kept) */
  private static attributes(tag: string): Record<string, string> {
    const attrs: Record<string, string> = {};
    for (const m of tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      const name = m[1] ?? "";
      const value = m[3] ?? m[4] ?? m[5] ?? "";
      attrs[name] = value;
      attrs[name.toLowerCase()] ??= value;
    }
    return attrs;
  }

  private static decode(text: string): string {
    return text.replace(/&amp;/g, "&").replace(/&#x2F;/gi, "/").replace(/&#47;/g, "/").replace(/&quot;/g, '"');
  }
}
