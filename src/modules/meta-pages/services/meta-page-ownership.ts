import type { GraphPage } from "../../../integrations/meta/meta-graph.client.js";
import type { PageConnectionDocumentView, PageLink, StoredPage } from "../types/meta-pages.types.js";

/** A Facebook page as one client property sees it. */
export interface PropertyPage {
  pageId: string;
  name: string | null;
  /** false: the page is in the property's own sign-in but linked to nobody, so its leads are dropped */
  leadsArrive: boolean;
  /** own: the hotel's own sign-in with Meta has it; eazotel: only Eazotel's (the agency's) sign-in has it */
  via: "own" | "eazotel";
}

/** What disconnecting Meta from one property changes. Worked out before anything is written. */
export interface MetaDisconnectPlan {
  /** pages whose leads stop reaching the property */
  pages: { pageId: string; name: string | null }[];
  /** the property's own sign-in document, if it has one */
  ownConnectionId: string | null;
  /** pages taken out of that document */
  removeFromOwn: string[];
  /** true when the document has nothing left (no page linked to anyone else): it is deleted */
  deleteOwn: boolean;
  /** pages no sign-in has any more: Meta is asked to stop sending their lead webhooks */
  unsubscribe: { pageId: string; pageToken: string }[];
}

/** What a new sign-in with Meta does to the signer's document and to the links. */
export interface MetaSignInPlan {
  /** the signer's document's new `pages` */
  pages: StoredPage[];
  /** pages now linked to the signing property: written to every copy, as the admin console does */
  linkToSigner: string[];
  /** granted pages left with another client: the signer gets none of their leads */
  keptWithOthers: { pageId: string; name: string | null; link: PageLink }[];
  /** pages kept in the document although the signer no longer granted them (linked to other clients) */
  keptNotGranted: string[];
  /** true when the signer signs in for other clients (Eazotel): new pages are left for staff to link */
  signerIsAgency: boolean;
}

/**
 * Who gets a Facebook page's leads, worked out from gian's pageconnections the way gian's lead
 * webhook reads them: it takes the first document (in _id order) whose copy of the page is linked
 * (`pages[].ndid/hid`), else the first document with the page; a copy without a link has its
 * leads saved with no client. Pure: no database, no Meta. Used by status, disconnect and sign-in.
 *
 * An "agency" is a client account whose own sign-in holds pages linked to other clients
 * (Eazotel signs in once for the clients whose ads it runs). Its unlinked pages are client pages
 * waiting for staff to link them, not its own.
 */
export class MetaPageOwnership {
  /** ndids whose sign-in holds pages linked to another client. */
  static agencies(docs: PageConnectionDocumentView[]): Set<string> {
    const agencies = new Set<string>();
    for (const doc of docs) {
      if (doc.pages.some((p) => {
        const link = MetaPageOwnership.linkOf(p);
        return link !== null && link.ndid !== doc.ndid;
      })) agencies.add(doc.ndid);
    }
    return agencies;
  }

  /** Where each page's leads go now: its first linked copy, in document (_id) order. */
  static effectiveLinks(docs: PageConnectionDocumentView[]): Map<string, PageLink> {
    const links = new Map<string, PageLink>();
    for (const doc of docs) {
      for (const page of doc.pages) {
        const link = MetaPageOwnership.linkOf(page);
        if (link && !links.has(page.id)) links.set(page.id, link);
      }
    }
    return links;
  }

  /** The pages of one property: those whose leads reach it, and its own sign-in's pages linked to nobody. */
  static forProperty(docs: PageConnectionDocumentView[], target: PageLink): PropertyPage[] {
    const agencies = MetaPageOwnership.agencies(docs);
    const links = MetaPageOwnership.effectiveLinks(docs);
    const pages = new Map<string, PropertyPage>();
    for (const doc of docs) {
      const ownDoc = doc.ndid === target.ndid;
      for (const page of doc.pages) {
        const effective = links.get(page.id);
        const reaches = effective !== undefined && MetaPageOwnership.same(effective, target);
        const strandedOwn =
          effective === undefined && ownDoc && doc.hid === target.hid && !agencies.has(doc.ndid);
        if (!reaches && !strandedOwn) continue;
        const known = pages.get(page.id);
        const name = MetaPageOwnership.text(page.name) ?? known?.name ?? null;
        pages.set(page.id, {
          pageId: page.id,
          name,
          leadsArrive: reaches,
          via: known?.via === "own" || ownDoc ? "own" : "eazotel",
        });
      }
    }
    return [...pages.values()].sort((a, b) => (a.name ?? a.pageId).localeCompare(b.name ?? b.pageId));
  }

  /**
   * Disconnecting Meta from a property stops its leads: every copy linked to it is unlinked (staff
   * can link it again), and its own sign-in drops those pages. Pages its sign-in holds for other
   * clients (and an agency's unlinked pages) stay, with the token, so nobody else loses leads.
   */
  static disconnectPlan(docs: PageConnectionDocumentView[], target: PageLink): MetaDisconnectPlan {
    const agencies = MetaPageOwnership.agencies(docs);
    const pages = MetaPageOwnership.forProperty(docs, target).map(({ pageId, name }) => ({ pageId, name }));
    const own = docs.find((d) => d.ndid === target.ndid) ?? null;

    const removeFromOwn = own
      ? own.pages
          .filter((p) => {
            const link = MetaPageOwnership.linkOf(p);
            if (link) return MetaPageOwnership.same(link, target);
            return own.hid === target.hid && !agencies.has(own.ndid);
          })
          .map((p) => p.id)
      : [];
    const removing = new Set(removeFromOwn);
    const left = own ? own.pages.filter((p) => !removing.has(p.id)) : [];

    // a page no other sign-in has any more: Meta should stop sending its leads to us
    const unsubscribe = own
      ? own.pages
          .filter((p) => removing.has(p.id) && p.access_token)
          .filter((p) => !docs.some((d) => d.id !== own.id && d.pages.some((q) => q.id === p.id)))
          .map((p) => ({ pageId: p.id, pageToken: p.access_token as string }))
      : [];

    return {
      pages,
      ownConnectionId: own?.id ?? null,
      removeFromOwn,
      deleteOwn: own !== null && left.length === 0,
      unsubscribe,
    };
  }

  /**
   * A sign-in with Meta from property `signer`. Each page it granted is linked to the signer
   * unless another client (not an agency) already has it; an agency's own sign-in links nothing
   * new (staff do it). Pages the signer no longer granted leave its document, except the ones
   * linked to other clients, which keep reaching them.
   */
  static signInPlan(
    docs: PageConnectionDocumentView[],
    signer: PageLink,
    granted: GraphPage[],
    accountId?: string,
  ): MetaSignInPlan {
    const agencies = MetaPageOwnership.agencies(docs);
    const sharedLogin = MetaPageOwnership.isSharedLogin(docs, signer, accountId);
    const signerIsAgency = agencies.has(signer.ndid) || sharedLogin;
    const links = MetaPageOwnership.effectiveLinks(docs);
    const own = docs.find((d) => d.ndid === signer.ndid) ?? null;
    const before = new Map((own?.pages ?? []).map((p) => [p.id, p]));

    const linkToSigner: string[] = [];
    const keptWithOthers: MetaSignInPlan["keptWithOthers"] = [];
    const pages: StoredPage[] = granted.map((g) => {
      const current = links.get(g.id) ?? null;
      let link: PageLink | null;
      if (current && MetaPageOwnership.same(current, signer)) link = signer;
      else if (current && (sharedLogin || !agencies.has(current.ndid))) {
        link = current;
        keptWithOthers.push({ pageId: g.id, name: g.name, link: current });
      } else if (signerIsAgency) link = current;
      else link = signer;
      if (link && MetaPageOwnership.same(link, signer) && !(current && MetaPageOwnership.same(current, signer))) {
        linkToSigner.push(g.id);
      }
      return { ...MetaPageOwnership.fromGraph(g, before.get(g.id) ?? null), ndid: link?.ndid ?? null, hid: link?.hid ?? null };
    });

    const grantedIds = new Set(granted.map((g) => g.id));
    const keptNotGranted: string[] = [];
    for (const page of own?.pages ?? []) {
      if (grantedIds.has(page.id)) continue;
      const link = MetaPageOwnership.linkOf(page);
      if (link && !MetaPageOwnership.same(link, signer)) {
        pages.push(page);
        keptNotGranted.push(page.id);
      }
    }
    return { pages, linkToSigner, keptWithOthers, keptNotGranted, signerIsAgency };
  }

  /**
   * This Facebook person has also signed in from another client account: a shared (agency) login that
   * can open many clients' pages. It links nothing new and never takes a page from another client.
   */
  static isSharedLogin(docs: PageConnectionDocumentView[], signer: PageLink, accountId?: string): boolean {
    return Boolean(accountId) && docs.some((d) => d.ndid !== signer.ndid && d.accountId === accountId);
  }

  /** The fields Meta owns, in gian's stored shape; anything else on the page stays. */
  static fromGraph(page: GraphPage, before: StoredPage | null): StoredPage {
    return {
      ...(before ?? {}),
      id: page.id,
      name: page.name,
      access_token: page.accessToken,
      ...(page.category ? { category: page.category } : {}),
      ...(page.picture ? { picture: page.picture } : {}),
      ...(page.instagram
        ? {
            instagram_business_account: {
              ig_id: page.instagram.igId,
              ...(page.instagram.username ? { username: page.instagram.username } : {}),
              ...(page.instagram.pictureUrl ? { profile_picture_url: page.instagram.pictureUrl } : {}),
              ...(page.instagram.followers !== null ? { followers_count: page.instagram.followers } : {}),
            },
          }
        : {}),
    };
  }

  static linkOf(page: StoredPage): PageLink | null {
    const ndid = MetaPageOwnership.text(page.ndid);
    const hid = page.hid === undefined || page.hid === null ? null : MetaPageOwnership.text(String(page.hid));
    return ndid && hid ? { ndid, hid } : null;
  }

  static same(a: PageLink, b: PageLink): boolean {
    return a.ndid === b.ndid && a.hid === b.hid;
  }

  private static text(value: unknown): string | null {
    return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
  }
}
