import type { GraphPage, MetaGraph } from "../../../integrations/meta/meta-graph.client.js";
import { MetaPagesService } from "../services/meta-pages.service.js";
import type {
  MetaPagesPort,
  PageConnectionDocumentView,
  PageConnectionStore,
  PageLink,
  StoredPage,
} from "../types/meta-pages.types.js";

/** In-memory pageconnections, with the same "link every copy" rule as the repository. */
export class InMemoryPageConnections implements PageConnectionStore {
  readonly docs: PageConnectionDocumentView[] = [];
  private nextId = 1;

  add(doc: Partial<PageConnectionDocumentView> & { ndid: string; hid: string; pages: StoredPage[] }): string {
    const id = (this.nextId++).toString(16).padStart(24, "0");
    this.docs.push({
      id,
      accountId: "meta-user",
      accountName: "Agency Person",
      accountEmail: null,
      longLivedToken: "user-token",
      updatedAt: null,
      ...doc,
    });
    return id;
  }

  async all() {
    return structuredClone(this.docs);
  }

  async findById(id: string) {
    const doc = this.docs.find((d) => d.id === id);
    return doc ? structuredClone(doc) : null;
  }

  async setLink(pageId: string, link: PageLink | null) {
    let matched = 0;
    for (const doc of this.docs) {
      const pages = doc.pages.filter((p) => p.id === pageId);
      if (pages.length) matched++;
      for (const page of pages) {
        page.ndid = link?.ndid ?? null;
        page.hid = link?.hid ?? null;
      }
    }
    return matched;
  }

  async savePages(id: string, pages: StoredPage[]) {
    const doc = this.docs.find((d) => d.id === id);
    if (doc) doc.pages = structuredClone(pages);
  }

  async unlinkProperty(property: PageLink) {
    let changed = 0;
    for (const doc of this.docs) {
      for (const page of doc.pages) {
        if (page.ndid === property.ndid && page.hid === property.hid) {
          page.ndid = null;
          page.hid = null;
          changed++;
        }
      }
    }
    return changed;
  }

  async deleteById(id: string) {
    const i = this.docs.findIndex((d) => d.id === id);
    if (i >= 0) this.docs.splice(i, 1);
  }

  async saveSignIn(
    ndid: string,
    hid: string,
    fields: { accountId: string; accountName: string | null; accountEmail: string | null; longLivedToken: string },
    pages: StoredPage[],
  ) {
    const doc = this.docs.find((d) => d.ndid === ndid);
    const values = {
      accountId: fields.accountId,
      accountName: fields.accountName,
      accountEmail: fields.accountEmail,
      longLivedToken: fields.longLivedToken,
      pages: structuredClone(pages),
    };
    if (doc) {
      Object.assign(doc, values);
      return doc.id;
    }
    return this.add({ ndid, hid, ...values });
  }
}

/** Meta's sign-in side: records unsubscribes. */
export class FakeMetaUnsubscriber {
  unsubscribed: string[] = [];
  async unsubscribeLeadgen(pageId: string) {
    this.unsubscribed.push(pageId);
    return { ok: true };
  }
}

/** Meta's Graph API with pages set by the test. */
export class FakeMetaGraph implements MetaGraph {
  pagesByToken = new Map<string, GraphPage[]>();
  subscribed: string[] = [];
  failSubscribe = new Set<string>();

  async pages(userToken: string) {
    return this.pagesByToken.get(userToken) ?? [];
  }

  async subscribeLeadgen(pageId: string) {
    if (this.failSubscribe.has(pageId)) return { ok: false as const, reason: "no permission" };
    this.subscribed.push(pageId);
    return { ok: true as const };
  }
}

export class TestMetaPages {
  static create(): {
    store: InMemoryPageConnections;
    graph: FakeMetaGraph;
    unsubscriber: FakeMetaUnsubscriber;
    port: MetaPagesPort;
  } {
    const store = new InMemoryPageConnections();
    const graph = new FakeMetaGraph();
    const unsubscriber = new FakeMetaUnsubscriber();
    return { store, graph, unsubscriber, port: new MetaPagesService(store, graph, unsubscriber) };
  }
}
