import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

export interface FetchedFile {
  /** the address the file finally came from, after redirects */
  url: string;
  body: Buffer;
  contentType: string;
}

export interface SafeFetchOptions {
  maxBytes: number;
  timeoutMs: number;
  accept: string;
}

export type HostResolver = (host: string) => Promise<string[]>;

const resolveHost: HostResolver = async (host) => (await lookup(host, { all: true })).map((a) => a.address);

/**
 * Downloads a public web page or picture for the server, for addresses that come from outside
 * (a hotel's website as Google lists it). Only http(s) on the usual ports, only public
 * addresses (never this server, the cloud's metadata address or a private network), every
 * redirect checked again, a time limit and a size limit, so a bad address can neither reach
 * inside nor fill the memory.
 */
export class SafeFetch {
  private static readonly blocked = SafeFetch.blockList();
  private static readonly MAX_REDIRECTS = 4;

  constructor(
    private readonly fetcher: typeof fetch = fetch,
    private readonly resolve: HostResolver = resolveHost,
  ) {}

  /** the file, or null when it can't be fetched safely (never throws) */
  async get(address: string, options: SafeFetchOptions): Promise<FetchedFile | null> {
    let url = address;
    try {
      for (let hop = 0; hop <= SafeFetch.MAX_REDIRECTS; hop++) {
        if (!(await this.allowed(url))) return null;
        const response = await this.fetcher(url, {
          redirect: "manual",
          signal: AbortSignal.timeout(options.timeoutMs),
          headers: { accept: options.accept, "user-agent": "Mozilla/5.0 (compatible; EazotelBot/1.0; +https://eazotel.com)" },
        });
        if (response.status >= 300 && response.status < 400) {
          const next = response.headers.get("location");
          await response.body?.cancel().catch(() => undefined);
          if (!next) return null;
          url = new URL(next, url).toString();
          continue;
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          return null;
        }
        const declared = Number(response.headers.get("content-length") ?? 0);
        if (declared > options.maxBytes) {
          await response.body?.cancel().catch(() => undefined);
          return null;
        }
        const body = await SafeFetch.read(response, options.maxBytes);
        if (!body) return null;
        return { url, body, contentType: response.headers.get("content-type") ?? "" };
      }
      return null;
    } catch {
      return null;
    }
  }

  /** an http(s) address on port 80/443 whose host is public */
  async allowed(address: string): Promise<boolean> {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      return false;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    if (url.username || url.password) return false;
    if (url.port && url.port !== "80" && url.port !== "443") return false;
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!host || /^localhost$/i.test(host) || host.endsWith(".localhost") || host.endsWith(".internal")) return false;
    const addresses = isIP(host) ? [host] : await this.resolve(host).catch(() => []);
    return addresses.length > 0 && addresses.every((ip) => SafeFetch.isPublic(ip));
  }

  static isPublic(ip: string): boolean {
    const version = isIP(ip);
    if (!version) return false;
    // an IPv4 address written as IPv6 (::ffff:10.0.0.1) is checked as IPv4
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
    if (mapped?.[1]) return !SafeFetch.blocked.check(mapped[1], "ipv4");
    return !SafeFetch.blocked.check(ip, version === 4 ? "ipv4" : "ipv6");
  }

  private static blockList(): BlockList {
    const list = new BlockList();
    for (const [net, bits] of [
      ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
      ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
    ] as const) list.addSubnet(net, bits, "ipv4");
    for (const [net, bits] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96]] as const) {
      list.addSubnet(net, bits, "ipv6");
    }
    return list;
  }

  /** the whole body, or null once it grows past the limit */
  private static async read(response: Response, maxBytes: number): Promise<Buffer | null> {
    if (!response.body) return Buffer.alloc(0);
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  }
}
