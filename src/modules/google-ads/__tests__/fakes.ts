import type {
  AdsCallAuth,
  AdsRow,
  GoogleAdsApi,
  MutateAnswer,
} from "../../../integrations/google-ads/google-ads-api.client.js";
import type { GoogleAdsOAuth, GoogleSignIn } from "../../../integrations/google-ads/google-oauth.client.js";
import { SecretBox } from "../../../shared/utils/secret-box.js";
import type { LegacyLogin, LegacyStore } from "../repositories/legacy.repository.js";
import type { GoogleKit } from "../services/google-access.js";
import type {
  AccountData,
  AdData,
  AdGroupData,
  AdsDataStore,
  BreakdownRow,
  CampaignData,
  KeywordData,
  ListQuery,
  MetricRow,
  ReadScope,
  StaleCopy,
  Summary,
} from "../types/ads-data.types.js";
import type {
  AccountLink,
  ChangeEntry,
  ChangeLog,
  ConnectionKind,
  ConnectionStatus,
  ConnectionStore,
  DirectoryEntry,
  DirectoryQuery,
  DirectoryStore,
  LinkQuery,
  LinkStore,
  NewConnection,
  NewSyncRun,
  OAuthState,
  OAuthStateStore,
  Page,
  StoredConnection,
  SyncCounts,
  SyncRun,
  SyncRunStore,
  SyncState,
} from "../types/google-ads.types.js";

let seq = 0;
const nextId = () => (++seq).toString(16).padStart(24, "0");

export class InMemoryConnections implements ConnectionStore {
  rows: StoredConnection[] = [];

  async upsert(c: NewConnection): Promise<StoredConnection> {
    const now = new Date();
    const existing = this.rows.find(
      (r) => r.kind === c.kind && r.ndid === c.ndid && r.googleAccountId === c.googleAccountId,
    );
    if (existing) {
      Object.assign(existing, {
        hid: c.hid,
        googleEmail: c.googleEmail,
        refreshTokenSealed: c.refreshTokenSealed,
        status: "active",
        lastError: null,
        lastErrorCode: null,
        updatedAt: now,
      });
      return { ...existing };
    }
    const row: StoredConnection = {
      id: nextId(),
      ...c,
      status: "active",
      lastError: null,
      lastErrorCode: null,
      accountsCheckedAt: null,
      accountCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.rows.push(row);
    return { ...row };
  }
  async findById(id: string) {
    const r = this.rows.find((x) => x.id === id);
    return r ? { ...r } : null;
  }
  async list(filter: { kind?: ConnectionKind; ndid?: string; status?: ConnectionStatus[] } = {}) {
    return this.rows
      .filter(
        (r) =>
          (!filter.kind || r.kind === filter.kind) &&
          (!filter.ndid || r.ndid === filter.ndid) &&
          (!filter.status || filter.status.includes(r.status)),
      )
      .map((r) => ({ ...r }));
  }
  async agencyByGoogleAccount(googleAccountId: string) {
    const r = this.rows.find(
      (x) => x.kind === "agency" && x.googleAccountId === googleAccountId && x.status !== "revoked",
    );
    return r ? { ...r } : null;
  }
  async markChecked(id: string, accountCount: number) {
    const r = this.rows.find((x) => x.id === id);
    if (r)
      Object.assign(r, {
        accountsCheckedAt: new Date(),
        accountCount,
        status: "active",
        lastError: null,
        lastErrorCode: null,
      });
  }
  async markBroken(id: string, code: string, words: string) {
    const r = this.rows.find((x) => x.id === id);
    if (r && r.status !== "revoked")
      Object.assign(r, {
        lastError: words,
        lastErrorCode: code,
        ...(code.startsWith("SIGN_IN") ? { status: "broken" } : {}),
      });
  }
  async markOk(id: string) {
    const r = this.rows.find((x) => x.id === id);
    if (r && r.status !== "revoked") Object.assign(r, { status: "active", lastError: null, lastErrorCode: null });
  }
  async revoke(id: string) {
    const r = this.rows.find((x) => x.id === id);
    if (r) Object.assign(r, { status: "revoked", refreshTokenSealed: "" });
  }
}

export class InMemoryDirectory implements DirectoryStore {
  rows: DirectoryEntry[] = [];

  async replaceForConnection(
    connectionId: string,
    entries: Omit<DirectoryEntry, "connectionId" | "missing" | "seenAt">[],
  ) {
    let added = 0;
    for (const e of entries) {
      const existing = this.rows.find((r) => r.connectionId === connectionId && r.customerId === e.customerId);
      if (existing) Object.assign(existing, e, { missing: false, seenAt: new Date() });
      else {
        added++;
        this.rows.push({ ...e, connectionId, missing: false, seenAt: new Date() });
      }
    }
    let missing = 0;
    for (const r of this.rows) {
      if (r.connectionId === connectionId && !entries.some((e) => e.customerId === r.customerId) && !r.missing) {
        r.missing = true;
        missing++;
      }
    }
    return { added, missing };
  }
  async find(q: DirectoryQuery) {
    return this.rows
      .filter(
        (r) =>
          (!q.connectionIds || q.connectionIds.includes(r.connectionId)) &&
          (!q.customerIds || q.customerIds.includes(r.customerId)) &&
          (q.includeManagers || !r.manager) &&
          (q.includeMissing || !r.missing) &&
          (!q.search ||
            (r.name ?? "").toLowerCase().includes(q.search.toLowerCase()) ||
            r.customerId.startsWith(q.search)),
      )
      .map((r) => ({ ...r }));
  }
  async routesTo(customerId: string) {
    return this.rows
      .filter((r) => r.customerId === customerId)
      .sort((a, b) => a.connectionKind.localeCompare(b.connectionKind) || Number(a.missing) - Number(b.missing))
      .map((r) => ({ ...r }));
  }
  async removeConnection(connectionId: string) {
    this.rows = this.rows.filter((r) => r.connectionId !== connectionId);
  }
}

export class InMemoryLinks implements LinkStore {
  rows: AccountLink[] = [];

  async find(customerId: string) {
    const r = this.rows.find((x) => x.customerId === customerId);
    return r ? structuredClone(r) : null;
  }
  async list(q: LinkQuery = {}) {
    return this.rows
      .filter(
        (r) =>
          (!q.ndid || r.ndid === q.ndid) &&
          (!q.customerIds || q.customerIds.includes(r.customerId)) &&
          (!q.connectionId || r.connectionId === q.connectionId),
      )
      .map((r) => structuredClone(r));
  }
  async save(link: Omit<AccountLink, "lastSync" | "lastSyncedAt" | "leadKey">) {
    const existing = this.rows.find((r) => r.customerId === link.customerId);
    if (existing) Object.assign(existing, link);
    else this.rows.push({ ...link, lastSync: null, lastSyncedAt: null, leadKey: null });
    return (await this.find(link.customerId))!;
  }
  async remove(customerId: string) {
    const r = await this.find(customerId);
    this.rows = this.rows.filter((x) => x.customerId !== customerId);
    return r;
  }
  async setSync(customerId: string, state: SyncState, succeeded: boolean) {
    const r = this.rows.find((x) => x.customerId === customerId);
    if (r) Object.assign(r, { lastSync: state, ...(succeeded ? { lastSyncedAt: state.at } : {}) });
  }
  async setRoute(customerId: string, connectionId: string, loginCustomerId: string) {
    const r = this.rows.find((x) => x.customerId === customerId);
    if (r) Object.assign(r, { connectionId, loginCustomerId });
  }
  async setLeadKey(customerId: string, leadKey: string) {
    const r = this.rows.find((x) => x.customerId === customerId);
    if (r && !r.leadKey) r.leadKey = leadKey;
  }
  async page(after: string | null, limit: number) {
    return this.rows
      .filter((r) => !after || r.customerId > after)
      .sort((a, b) => a.customerId.localeCompare(b.customerId))
      .slice(0, limit)
      .map((r) => structuredClone(r));
  }
}

export class InMemoryRuns implements SyncRunStore {
  rows: (SyncRun & { dailyKey?: string })[] = [];

  async enqueue(run: NewSyncRun) {
    const active = this.rows.find(
      (r) => r.customerId === run.customerId && (r.status === "queued" || r.status === "running"),
    );
    if (active) return { run: { ...active }, created: false };
    if (run.dailyKey) {
      const daily = this.rows.find((r) => r.customerId === run.customerId && r.dailyKey === run.dailyKey);
      if (daily) return { run: { ...daily }, created: false };
    }
    const row: SyncRun & { dailyKey?: string } = {
      id: nextId(),
      customerId: run.customerId,
      ndid: run.ndid,
      trigger: run.trigger,
      requestedBy: run.requestedBy,
      start: run.start,
      end: run.end,
      campaignId: run.campaignId,
      status: "queued",
      attempts: 0,
      counts: null,
      error: null,
      errorCode: null,
      createdAt: new Date(Date.now() + this.rows.length),
      startedAt: null,
      heartbeatAt: null,
      finishedAt: null,
      ...(run.dailyKey ? { dailyKey: run.dailyKey } : {}),
    };
    this.rows.push(row);
    return { run: { ...row }, created: true };
  }
  async claim(_worker: string, staleBefore: Date) {
    const r = this.rows.find(
      (x) =>
        x.status === "queued" ||
        (x.status === "running" && (x.heartbeatAt ?? new Date(0)) < staleBefore && x.attempts < 3),
    );
    if (!r) return null;
    Object.assign(r, { status: "running", startedAt: new Date(), heartbeatAt: new Date(), attempts: r.attempts + 1 });
    return { ...r };
  }
  async heartbeat(id: string) {
    const r = this.rows.find((x) => x.id === id);
    if (r) r.heartbeatAt = new Date();
  }
  async finish(
    id: string,
    o: { status: "done" | "failed"; counts: SyncCounts | null; error: string | null; errorCode: string | null },
  ) {
    const r = this.rows.find((x) => x.id === id);
    if (!r) return null;
    Object.assign(r, o, { finishedAt: new Date() });
    return { ...r };
  }
  async findById(id: string) {
    const r = this.rows.find((x) => x.id === id);
    return r ? { ...r } : null;
  }
  async recent(customerId: string, limit: number) {
    return this.rows
      .filter((r) => r.customerId === customerId)
      .slice(-limit)
      .reverse();
  }
  async countManualSince(customerId: string, since: Date) {
    return this.rows.filter((r) => r.customerId === customerId && r.trigger === "manual" && r.createdAt >= since)
      .length;
  }
  async cancelQueued(customerId: string) {
    for (const r of this.rows)
      if (r.customerId === customerId && r.status === "queued")
        Object.assign(r, { status: "failed", errorCode: "UNLINKED" });
  }
}

export class InMemoryStates implements OAuthStateStore {
  rows = new Map<string, OAuthState>();
  async create(state: OAuthState) {
    const token = `state-${nextId()}`;
    this.rows.set(token, state);
    return token;
  }
  async take(token: string) {
    const s = this.rows.get(token) ?? null;
    this.rows.delete(token);
    return s;
  }
}

export class InMemoryChanges implements ChangeLog {
  rows: (ChangeEntry & { at: Date })[] = [];
  async add(e: ChangeEntry) {
    this.rows.push({ ...e, at: new Date() });
  }
  async countSince(accountId: string, since: Date) {
    return this.rows.filter((r) => r.accountId === accountId && r.at >= since).length;
  }
  async recent(f: { ndid?: string; accountId?: string }, limit: number) {
    return this.rows
      .filter((r) => (!f.ndid || r.ndid === f.ndid) && (!f.accountId || r.accountId === f.accountId))
      .slice(-limit)
      .reverse();
  }
}

/** Records what the sync writes, per client and account. */
export class InMemoryAdsData implements AdsDataStore {
  accounts: AccountData[] = [];
  campaignRows: (CampaignData & { ndid: string; accountId: string })[] = [];
  adGroupRows: (AdGroupData & { ndid: string; accountId: string })[] = [];
  adRows: (AdData & { ndid: string; accountId: string })[] = [];
  keywordRows: (KeywordData & { ndid: string; accountId: string })[] = [];
  metricRows: (MetricRow & { ndid: string; accountId: string })[] = [];

  async writeAccount(a: AccountData) {
    this.accounts = this.accounts.filter((x) => !(x.ndid === a.ndid && x.customerId === a.customerId));
    this.accounts.push(a);
  }
  async writeCampaigns(ndid: string, accountId: string, rows: CampaignData[]) {
    for (const r of rows) {
      this.campaignRows = this.campaignRows.filter((x) => !(x.ndid === ndid && x.campaignId === r.campaignId));
      this.campaignRows.push({ ...r, ndid, accountId });
    }
  }
  async writeAdGroups(ndid: string, accountId: string, rows: AdGroupData[]) {
    this.adGroupRows.push(...rows.map((r) => ({ ...r, ndid, accountId })));
  }
  async writeAds(ndid: string, accountId: string, rows: AdData[]) {
    this.adRows.push(...rows.map((r) => ({ ...r, ndid, accountId })));
  }
  async writeKeywords(ndid: string, accountId: string, rows: KeywordData[]) {
    this.keywordRows.push(...rows.map((r) => ({ ...r, ndid, accountId })));
  }
  async markRemoved() {}
  async replaceMetrics(
    ndid: string,
    accountId: string,
    range: { start: string; end: string; campaignId: string | null },
    rows: MetricRow[],
  ) {
    this.metricRows = this.metricRows.filter(
      (m) => !(m.ndid === ndid && m.accountId === accountId && m.date >= range.start && m.date <= range.end),
    );
    this.metricRows.push(...rows.map((r) => ({ ...r, ndid, accountId })));
    return rows.length;
  }
  async removeAccount(ndid: string, accountId: string) {
    const before = this.campaignRows.length + this.metricRows.length + this.accounts.length;
    const keep = <T extends { ndid: string; accountId?: string; customerId?: string }>(x: T) =>
      !(x.ndid === ndid && (x.accountId ?? x.customerId) === accountId);
    this.campaignRows = this.campaignRows.filter(keep);
    this.adGroupRows = this.adGroupRows.filter(keep);
    this.adRows = this.adRows.filter(keep);
    this.keywordRows = this.keywordRows.filter(keep);
    this.metricRows = this.metricRows.filter(keep);
    this.accounts = this.accounts.filter(keep);
    return { all: before - (this.campaignRows.length + this.metricRows.length + this.accounts.length) };
  }
  async staleCopies(links: { ndid: string; customerId: string }[]): Promise<StaleCopy[]> {
    return this.accounts
      .filter((a) => !links.some((l) => l.ndid === a.ndid && l.customerId === a.customerId))
      .map((a) => ({ ndid: a.ndid, customerId: a.customerId, name: a.name, campaigns: 0, updatedAt: null }));
  }
  async setStatus() {}
  async setBudget() {}
  async saveNewCampaign(ndid: string, accountId: string, c: CampaignData) {
    await this.writeCampaigns(ndid, accountId, [c]);
  }
  async campaigns(
    scope: ReadScope,
    accountId: string,
    q: ListQuery,
  ): Promise<Page<CampaignData & { accountId: string }>> {
    const items = scope.accountIds.includes(accountId)
      ? this.campaignRows.filter((c) => c.ndid === scope.ndid && c.accountId === accountId)
      : [];
    return {
      items: items.slice((q.page - 1) * q.limit, q.page * q.limit),
      page: q.page,
      limit: q.limit,
      total: items.length,
      hasMore: q.page * q.limit < items.length,
    };
  }
  async adGroups(_s: ReadScope, _c: string, q: ListQuery) {
    return { items: [], page: q.page, limit: q.limit, total: 0, hasMore: false };
  }
  async ads(_s: ReadScope, _g: string, q: ListQuery) {
    return { items: [], page: q.page, limit: q.limit, total: 0, hasMore: false };
  }
  async owned(scope: ReadScope, accountId: string, _level: string, ids: string[]) {
    return this.campaignRows
      .filter((c) => c.ndid === scope.ndid && c.accountId === accountId && ids.includes(c.campaignId))
      .map((c) => ({ id: c.campaignId }));
  }
  async summary(): Promise<Summary> {
    const t = { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionsValue: 0 };
    return {
      totals: t,
      derived: {
        ctr: 0,
        averageCpc: 0,
        conversionRate: 0,
        costPerConversion: 0,
        roas: 0,
        searchImpressionShare: null,
        searchImpressionShareApprox: false,
      },
      series: [],
    };
  }
  async devices() {
    return [];
  }
  async breakdown(): Promise<{ rows: BreakdownRow[]; levelSynced: boolean }> {
    return { rows: [], levelSynced: false };
  }
  async lastActivity() {
    return null;
  }
}

export class FakeLegacy implements LegacyStore {
  flags: { ndid: string; hid: string; on: boolean }[] = [];
  legacyLogins: LegacyLogin[] = [];
  tokens = new Map<string, string>();
  turnedOff: { googleAccountId: string; ndid: string }[] = [];
  async setIntegrationFlag(ndid: string, hid: string, on: boolean) {
    this.flags.push({ ndid, hid, on });
  }
  async logins() {
    return this.legacyLogins;
  }
  async loginToken(googleAccountId: string) {
    return this.tokens.get(googleAccountId) ?? null;
  }
  async turnOffLogin(googleAccountId: string, ndid: string) {
    this.turnedOff.push({ googleAccountId, ndid });
    return 1;
  }
}

/** Google, answering from tables the test fills. */
export class FakeGoogle implements GoogleAdsOAuth, GoogleAdsApi {
  /** code -> sign-in */
  signIns = new Map<string, GoogleSignIn>();
  /** access token -> top-level customer ids */
  accessible = new Map<string, string[]>();
  /** `${customerId}|${query start}` -> rows (the first matching prefix wins) */
  answers: { customerId: string; startsWith: string; rows: AdsRow[] | Error }[] = [];
  mutations: {
    customerId: string;
    operations: Record<string, unknown>[];
    validateOnly: boolean;
    loginCustomerId: string | null | undefined;
  }[] = [];
  searches: { customerId: string; query: string; loginCustomerId: string | null | undefined }[] = [];
  mutateError: Error | null = null;

  consentUrl(state: string) {
    return `https://accounts.google.test/consent?state=${state}`;
  }
  async exchange(code: string) {
    const s = this.signIns.get(code);
    if (!s) throw new Error("bad code");
    return s;
  }
  async accessToken(refreshToken: string) {
    return `access:${refreshToken}`;
  }
  async revoke() {
    return true;
  }
  async accessibleCustomers(accessToken: string) {
    return this.accessible.get(accessToken) ?? [];
  }
  async search(auth: AdsCallAuth, customerId: string, query: string) {
    this.searches.push({ customerId, query, loginCustomerId: auth.loginCustomerId });
    const hit = this.answers.find((a) => a.customerId === customerId && query.startsWith(a.startsWith));
    if (!hit) return [];
    if (hit.rows instanceof Error) throw hit.rows;
    return hit.rows;
  }
  async mutate(
    auth: AdsCallAuth,
    customerId: string,
    operations: Record<string, unknown>[],
    options: { validateOnly?: boolean } = {},
  ): Promise<MutateAnswer> {
    if (this.mutateError) throw this.mutateError;
    this.mutations.push({
      customerId,
      operations,
      validateOnly: Boolean(options.validateOnly),
      loginCustomerId: auth.loginCustomerId,
    });
    return {
      mutateOperationResponses: [{}, { campaignResult: { resourceName: `customers/${customerId}/campaigns/777` } }],
    };
  }

  kit(): GoogleKit {
    return { oauth: this, api: this, box: new SecretBox("test-secret-test-secret-test-secret-!!") };
  }
}
