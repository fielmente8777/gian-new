import { DENIED, READ_POSTS, VIEWER_SERVICES, type ViewerService } from "../constants/viewer-access.js";
import { AREA_PATHS, PROPERTY_FIELDS, type ViewerAreaId } from "../constants/viewer-areas.js";
import type { ViewerAccess } from "../types/viewers.types.js";

export type AccessDecision =
  | { allowed: true }
  | { allowed: false; reason: "service" | "method" | "path" | "area" | "property" };

/**
 * Decides whether a view-only login may make one request through the gateway. Pure: no I/O,
 * so every rule is covered by unit tests (constants/viewer-access.ts holds the lists).
 *
 * The path is cleaned first, the same way the backends will read it: Express routes ignore
 * case and a trailing slash, URLs resolve "." / ".." (also written %2e), and Flask (nexon)
 * decodes %XX before routing. The rules are matched on the decoded form, and a path carrying an
 * encoded "/", "\" or "." (which a backend might decode into a different route) is refused
 * outright: the dashboard never sends one.
 */
export class ViewerAccessPolicy {
  static isService(value: string): value is ViewerService {
    return (VIEWER_SERVICES as readonly string[]).includes(value);
  }

  /**
   * The path the backend will receive: dot-segments resolved, repeated slashes collapsed.
   * Case is kept (nexon tokens sit in paths); compare with `key()`.
   */
  static clean(path: string): string {
    // collapse first: "//api/..." would otherwise be read as a host name
    const collapsed = `/${path}`.replace(/\/{2,}/g, "/");
    return new URL(collapsed, "http://viewer.invalid").pathname.replace(/\/{2,}/g, "/");
  }

  /** What the rules are matched on: decoded, lower case, no trailing slash. Null when it can't be decoded. */
  static key(cleanPath: string): string | null {
    let decoded: string;
    try {
      decoded = decodeURIComponent(cleanPath);
    } catch {
      return null;
    }
    const lower = decoded.toLowerCase();
    return lower.length > 1 ? lower.replace(/\/+$/, "") : lower;
  }

  /** an encoded "/", "\" or ".", a raw "\", or a dot-segment left after decoding */
  private static suspicious(cleanPath: string, key: string): boolean {
    return /%2f|%5c|%2e|\\/i.test(cleanPath) || /(^|\/)\.{1,2}(\/|$)/.test(key);
  }

  /** The area a backend path belongs to, or null for paths every viewer may read. */
  static areaOf(service: ViewerService, key: string): ViewerAreaId | null {
    return AREA_PATHS[service].find(([rule]) => rule.test(key))?.[1] ?? null;
  }

  /** Every property a request names in its query or (top-level) JSON body: hid, hId, hotelId. */
  static propertiesIn(query: Record<string, unknown>, body: unknown): string[] {
    const found: string[] = [];
    const take = (value: unknown) => {
      for (const v of Array.isArray(value) ? value : [value]) {
        if (typeof v === "string" || typeof v === "number") for (const part of String(v).split(",")) if (part.trim()) found.push(part.trim());
      }
    };
    for (const field of PROPERTY_FIELDS) take(query[field]);
    if (body && typeof body === "object" && !Array.isArray(body)) for (const field of PROPERTY_FIELDS) take((body as Record<string, unknown>)[field]);
    return found;
  }

  /**
   * `access` (left out = everything): a path in an area the login doesn't have is refused, and
   * so is a request naming a property outside its properties (`properties`, from propertiesIn).
   */
  decide(service: string, method: string, cleanPath: string, access?: ViewerAccess, properties: string[] = []): AccessDecision {
    if (!ViewerAccessPolicy.isService(service)) return { allowed: false, reason: "service" };
    const key = ViewerAccessPolicy.key(cleanPath);
    if (key === null || ViewerAccessPolicy.suspicious(cleanPath, key)) return { allowed: false, reason: "path" };
    if (DENIED[service].some((rule) => rule.test(key))) return { allowed: false, reason: "path" };
    if (access?.areas) {
      const area = ViewerAccessPolicy.areaOf(service, key);
      if (area && !access.areas.includes(area)) return { allowed: false, reason: "area" };
    }
    if (access?.hids && properties.some((hid) => !access.hids!.includes(hid))) return { allowed: false, reason: "property" };
    const verb = method.toUpperCase();
    if (verb === "GET" || verb === "HEAD") return { allowed: true };
    if (verb === "POST" && READ_POSTS[service].some((rule) => rule.test(key))) return { allowed: true };
    return { allowed: false, reason: "method" };
  }
}
