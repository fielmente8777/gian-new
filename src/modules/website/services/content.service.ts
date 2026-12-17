import { BadRequestError, ConflictError, NotFoundError } from "../../../shared/errors/http-errors.js";
import type { MediaUrls } from "../../../integrations/aws/media-urls.js";
import type { AuthContext } from "../../auth/index.js";
import type { ContentItem, ContentList, Policies, Profile, ProfilePatch, PropertyKey, PublicContent, SiteRef, WebsiteStore } from "../types/website.types.js";
import {
  cleanText,
  FOOTER_FIELDS,
  itemKey,
  LIST_SECTIONS,
  POLICY_FIELDS,
  REVIEW_FIELDS,
  SOCIAL_FIELDS,
  TRACKING_FIELDS,
  type ListSection,
  type PolicyName,
  type SectionDef,
} from "./content-sections.js";
import { WebsiteAccess } from "./website-access.js";

type Raw = Record<string, unknown>;

/**
 * The website's text content in nexon's WebsiteData shapes, which the live sites read:
 * FAQ, events, blog posts and offers (lists), the three policies, and the profile (footer
 * contact details, social links, review links, tracking codes).
 *
 * Fixes over nexon's /cms/operation/* and /cms/edit/*: every item can be edited (nexon had no
 * edit for offers and lost event dates on edit), a list is changed only if nobody changed it
 * meanwhile (409 CONTENT_CHANGED instead of deleting the wrong item), and photos are CloudFront links.
 */
export class ContentService {
  constructor(
    private readonly store: WebsiteStore,
    private readonly domainOf: (ndid: string) => Promise<string | null>,
    private readonly mediaUrls?: MediaUrls,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /* ------------------------------------------------------------ lists */

  async list(ctx: AuthContext, hid: string, section: ListSection): Promise<ContentList> {
    const site = await this.site(WebsiteAccess.read(ctx, hid));
    return this.view(site, section);
  }

  async add(ctx: AuthContext, hid: string, section: ListSection, input: unknown): Promise<ContentList> {
    const def = LIST_SECTIONS[section];
    const item = this.parse(def, input);
    return this.change(ctx, hid, section, (raws) => {
      if (raws.length >= def.max) throw new BadRequestError(`This list can hold up to ${def.max} items`, { code: "CONTENT_FULL" });
      return [...raws, def.toStored(item, null, this.now())];
    });
  }

  async update(ctx: AuthContext, hid: string, section: ListSection, key: string, input: unknown): Promise<ContentList> {
    const def = LIST_SECTIONS[section];
    const item = this.parse(def, input);
    return this.change(ctx, hid, section, (raws) => {
      const at = ContentService.indexOf(raws, key);
      return raws.map((r, i) => (i === at ? def.toStored(item, ContentService.asRaw(r), this.now()) : r));
    });
  }

  async remove(ctx: AuthContext, hid: string, section: ListSection, key: string): Promise<ContentList> {
    return this.change(ctx, hid, section, (raws) => {
      const at = ContentService.indexOf(raws, key);
      return raws.filter((_, i) => i !== at);
    });
  }

  /** the same items in a new order (every key once) */
  async reorder(ctx: AuthContext, hid: string, section: ListSection, keys: string[]): Promise<ContentList> {
    return this.change(ctx, hid, section, (raws) => {
      const have = raws.map(itemKey);
      if (keys.length !== have.length || [...keys].sort().join() !== [...have].sort().join()) {
        throw new BadRequestError("Send every item once, in the new order", { code: "CONTENT_ORDER_MISMATCH" });
      }
      const left = raws.map((r, i) => ({ r, k: have[i] }));
      return keys.map((k) => left.splice(left.findIndex((x) => x.k === k), 1)[0]?.r);
    });
  }

  /** read the list, work out the next one, write it only if the list is still the one read */
  private async change(ctx: AuthContext, hid: string, section: ListSection, next: (raws: unknown[]) => unknown[]): Promise<ContentList> {
    const def = LIST_SECTIONS[section];
    const site = await this.site(WebsiteAccess.write(ctx, hid));
    const current = site.hotel?.[def.stored];
    const raws = Array.isArray(current) ? current : [];
    const updated = next(raws);
    if (!(await this.store.replaceList(site, hid, def.stored, Array.isArray(current) ? current : null, updated))) {
      throw ContentService.changed();
    }
    return this.view({ ...site, hotel: { ...site.hotel, [def.stored]: updated } }, section);
  }

  private view(site: SiteRef, section: ListSection): ContentList {
    const def = LIST_SECTIONS[section];
    const current = site.hotel?.[def.stored];
    const items: ContentItem[] = (Array.isArray(current) ? current : [])
      .map((raw) => ({ raw, clean: ContentService.asRaw(raw) }))
      .filter(({ raw }) => raw && typeof raw === "object")
      .map(({ raw, clean }) => {
        const item = def.toClean(clean);
        if (def.photo && item[def.photo]) item[def.photo] = this.cdn(item[def.photo] as string);
        return { key: itemKey(raw), ...item };
      });
    return { section, max: def.max, items };
  }

  private parse(def: SectionDef, input: unknown): Raw {
    const result = def.schema.safeParse(input);
    if (!result.success) {
      const issue = result.error.issues[0];
      throw new BadRequestError(issue?.message ?? "Check the item", {
        code: "VALIDATION_FAILED",
        details: result.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
      });
    }
    const item = { ...result.data };
    if (def.photo && item[def.photo]) item[def.photo] = this.cdn(item[def.photo] as string);
    return item;
  }

  /* ------------------------------------------------------------ policies */

  async policies(ctx: AuthContext, hid: string): Promise<Policies> {
    const site = await this.site(WebsiteAccess.read(ctx, hid));
    return ContentService.policiesOf(site);
  }

  /** changes the policies sent; the others stay as they are */
  async updatePolicies(ctx: AuthContext, hid: string, patch: Partial<Policies>): Promise<Policies> {
    const site = await this.site(WebsiteAccess.write(ctx, hid));
    const now = ContentService.policiesOf(site);
    const next = { ...now, ...patch };
    const tc = site.hotel?.TermsConditions;
    // nexon's shape is [{Privacy}, {Cancellation}, {TermsServices}]: write one slot when it's there
    const standard = Array.isArray(tc) && POLICY_FIELDS.every((f, i) => tc[i] && typeof tc[i] === "object" && f.stored in (tc[i] as object));
    const fields: Record<string, unknown> = standard
      ? Object.fromEntries(
          POLICY_FIELDS.map((f, i) => [f, i] as const)
            .filter(([f]) => patch[f.name] !== undefined)
            .map(([f, i]) => [`TermsConditions.${i}`, { [f.stored]: next[f.name] }]),
        )
      : { TermsConditions: POLICY_FIELDS.map((f) => ({ [f.stored]: next[f.name] })) };
    if (Object.keys(fields).length > 0 && !(await this.store.setFields(site, hid, fields))) throw ContentService.notFound();
    return next;
  }

  private static policiesOf(site: SiteRef): Policies {
    const tc = site.hotel?.TermsConditions;
    const merged: Raw = Object.assign({}, ...(Array.isArray(tc) ? tc.filter((x) => x && typeof x === "object") : []));
    return Object.fromEntries(POLICY_FIELDS.map((f) => [f.name, cleanText(merged[f.stored])])) as Record<PolicyName, string>;
  }

  /* ------------------------------------------------------------ profile */

  async profile(ctx: AuthContext, hid: string): Promise<Profile> {
    const site = await this.site(WebsiteAccess.read(ctx, hid));
    return this.profileOf(site);
  }

  /** changes the fields sent, section by section; nothing else is touched */
  async updateProfile(ctx: AuthContext, hid: string, patch: ProfilePatch): Promise<Profile> {
    const key = WebsiteAccess.write(ctx, hid);
    const site = await this.site(key);
    const hotel = site.hotel ?? {};
    const fields: Record<string, unknown> = {};
    const mirror: Record<string, unknown> = {};

    if (patch.footer && Object.keys(patch.footer).length > 0) {
      const footer = { ...patch.footer };
      if (footer.logo) footer.logo = this.cdn(footer.logo);
      const changes = ContentService.storedNames(footer, FOOTER_FIELDS);
      Object.assign(fields, ContentService.objectWrite("Footer", hotel.Footer, changes, Object.values(FOOTER_FIELDS)));
      // nexon keeps the footer on the booking engine records too
      mirror.Footer = { ...Object.fromEntries(Object.values(FOOTER_FIELDS).map((f) => [f, ""])), ...ContentService.asRaw(hotel.Footer), ...changes };
    }

    const links: Raw = {};
    const currentLinks = ContentService.asRaw(hotel.Links);
    for (const [name, value] of Object.entries(patch.social ?? {})) {
      const stored = SOCIAL_FIELDS[name as keyof typeof SOCIAL_FIELDS];
      if (!stored || !value) continue;
      // two spellings live for Tripadvisor: write the one(s) the record has
      const names = name === "tripadvisor" && "Tripadvisor" in currentLinks ? [stored, "Tripadvisor"] : [stored];
      for (const n of names) {
        if (value.url !== undefined) links[n] = value.url;
        if (value.show !== undefined) links[`${n}Required`] = value.show;
      }
    }
    if (Object.keys(links).length > 0) {
      Object.assign(fields, ContentService.objectWrite("Links", hotel.Links, links, Object.values(SOCIAL_FIELDS)));
      mirror.Links = { ...currentLinks, ...links };
    }

    const reviews = {
      ...ContentService.storedNames(patch.reviews ?? {}, REVIEW_FIELDS),
      ...ContentService.storedNames(patch.tracking ?? {}, TRACKING_FIELDS),
    };
    if (Object.keys(reviews).length > 0) Object.assign(fields, ContentService.objectWrite("Reviews", hotel.Reviews, reviews, [...Object.values(REVIEW_FIELDS), ...Object.values(TRACKING_FIELDS)]));

    if (Object.keys(fields).length > 0) {
      if (!(await this.store.setFields(site, hid, fields))) throw ContentService.notFound();
      if (Object.keys(mirror).length > 0) await this.store.mirrorToEngine(key.ndid, hid, mirror);
    }
    return this.profileOf(await this.site(key));
  }

  private profileOf(site: SiteRef): Profile {
    const footer = ContentService.asRaw(site.hotel?.Footer);
    const links = ContentService.asRaw(site.hotel?.Links);
    const reviews = ContentService.asRaw(site.hotel?.Reviews);
    const pick = <T extends Record<string, string>>(map: T, raw: Raw) =>
      Object.fromEntries(Object.entries(map).map(([name, stored]) => [name, cleanText(raw[stored])])) as Record<keyof T, string>;
    const out = pick(FOOTER_FIELDS, footer);
    if (out.logo) out.logo = this.cdn(out.logo);
    return {
      footer: out,
      social: Object.fromEntries(
        Object.entries(SOCIAL_FIELDS).map(([name, stored]) => {
          const url = cleanText(links[stored]) || (name === "tripadvisor" ? cleanText(links.Tripadvisor) : "");
          const show = links[`${stored}Required`] ?? (name === "tripadvisor" ? links.TripadvisorRequired : undefined);
          return [name, { url, show: typeof show === "boolean" ? show : null }];
        }),
      ) as Profile["social"],
      reviews: pick(REVIEW_FIELDS, reviews),
      tracking: pick(TRACKING_FIELDS, reviews),
    };
  }

  /** { phone: "1" } -> { Phone: "1" } (only the names the map knows, only sent values) */
  private static storedNames(values: Record<string, string | undefined>, map: Record<string, string>): Raw {
    return Object.fromEntries(
      Object.entries(values)
        .filter(([name, v]) => v !== undefined && name in map)
        .map(([name, v]) => [map[name], v]),
    );
  }

  /**
   * Named fields when the object is there (its other fields kept); when it is missing or null, the
   * whole object in nexon's shape (every field, empty unless sent).
   */
  private static objectWrite(stored: string, current: unknown, changes: Raw, allFields: string[]): Record<string, unknown> {
    if (current && typeof current === "object" && !Array.isArray(current)) {
      return Object.fromEntries(Object.entries(changes).map(([k, v]) => [`${stored}.${k}`, v]));
    }
    return { [stored]: { ...Object.fromEntries(allFields.map((f) => [f, ""])), ...changes } };
  }

  /* ------------------------------------------------------------ public */

  /**
   * All the website's text content in one read, for the hotel's own site or a developer's: the
   * same content the live site shows anyway. No sign-in, so no keys (they are for editing).
   * A property without a website answers empty sections, never an error.
   */
  async publicContent(ndid: string, hid: string): Promise<PublicContent> {
    const site = await this.store.site({ ndid, hid }, await this.domainOf(ndid));
    const empty: SiteRef = { id: null, hotel: {} };
    const s = site?.hotel ? site : empty;
    const list = (section: ListSection) => this.view(s, section).items.map(({ key: _key, ...item }) => item);
    return {
      faq: list("faq"),
      events: list("events"),
      blogs: list("blogs"),
      offers: list("offers"),
      policies: ContentService.policiesOf(s),
      profile: this.profileOf(s),
    };
  }

  /* ------------------------------------------------------------ shared */

  private cdn = (link: string) => (this.mediaUrls ? this.mediaUrls.toPublic(link) : link);

  private async site(key: PropertyKey): Promise<SiteRef> {
    const site = await this.store.site(key, await this.domainOf(key.ndid));
    if (!site || !site.hotel) throw ContentService.notFound();
    return site;
  }

  private static indexOf(raws: unknown[], key: string): number {
    const at = raws.findIndex((r) => itemKey(r) === key);
    if (at < 0) throw ContentService.changed();
    return at;
  }

  private static asRaw(v: unknown): Raw {
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {};
  }

  private static changed(): ConflictError {
    return new ConflictError("This was changed meanwhile (maybe in another tab). Reload and try again.", { code: "CONTENT_CHANGED" });
  }

  private static notFound(): NotFoundError {
    return new NotFoundError("This property has no website yet", { code: "WEBSITE_NOT_FOUND" });
  }
}
