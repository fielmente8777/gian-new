import type { Logger } from "../../../shared/logger/logger.js";
import type {
  OpenAiUsageApi,
  ProviderCostStore,
  ProviderFailure,
  ServiceUsage,
  TrackedCostStore,
} from "../types/ai-credits.types.js";
import { UtcDays } from "./utc-days.js";

const CACHE_MS = 10 * 60_000;
const round = (n: number, places = 4) => Number(n.toFixed(places));

export interface UsageDay {
  date: string;
  spendUsd: number;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  /** spend per model that day (from OpenAI's cost line items) */
  spendByModel: Record<string, number>;
}

export interface OpenAiUsageView {
  /** false: OPENAI_ADMIN_KEY is not set, so only gian's own records are shown */
  configured: boolean;
  from: string;
  to: string;
  /** set when OpenAI's Usage API could not be read; spend still comes from the synced costs */
  usageError: string | null;
  totals: {
    spendUsd: number;
    requests: number;
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    /** calls gian made in the period, every provider */
    calls: number;
    failedCalls: number;
  };
  daily: UsageDay[];
  models: { model: string; spendUsd: number; requests: number; inputTokens: number; outputTokens: number }[];
  apiKeys: {
    id: string;
    name: string;
    redactedValue: string;
    project: string;
    owner: string | null;
    createdAt: Date | null;
    lastUsedAt: Date | null;
    requests: number;
    inputTokens: number;
    outputTokens: number;
  }[];
  projects: { id: string; name: string; status: string; spendUsd: number; requests: number }[];
  /** where Eazotel uses AI: each feature with its provider and model (gian's aiprovidercalls) */
  services: ServiceUsage[];
  /** why calls failed in the period, most frequent first */
  failures: ProviderFailure[];
}

/**
 * The console's OpenAI usage screen, laid out like OpenAI's own dashboard: spend per day and
 * model, requests and tokens, each API key and project, plus what OpenAI can't show: which
 * Eazotel feature made the calls and why some failed.
 *
 *   spend          ai_provider_cost_daily (synced from OpenAI's Costs API every 6 hours)
 *   requests/keys  OpenAI's Usage API and Projects API, read live with the admin key
 *   features       gian's aiprovidercalls (every provider: OpenAI, Anthropic, Sarvam, Groq…)
 *
 * OpenAI's answers are kept 10 minutes, so opening the screen again costs nothing.
 */
export class OpenAiUsageService {
  private cache = new Map<string, { at: number; value: Promise<OpenAiUsageView> }>();

  constructor(
    private readonly api: OpenAiUsageApi | null,
    private readonly costs: Pick<ProviderCostStore, "costRows">,
    private readonly tracked: Pick<TrackedCostStore, "failures" | "byService">,
    private readonly logger: Logger,
  ) {}

  view(days: number, now: Date): Promise<OpenAiUsageView> {
    const to = UtcDays.of(now);
    const key = `${days}|${to}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const value = this.build(days, now).catch((err) => {
      this.cache.delete(key);
      throw err;
    });
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  private async build(days: number, now: Date): Promise<OpenAiUsageView> {
    const to = UtcDays.of(now);
    const from = UtcDays.add(to, -(days - 1));
    const since = UtcDays.start(from);
    const [costRows, services, failures, live] = await Promise.all([
      this.costs.costRows(from, to),
      this.tracked.byService(since),
      this.tracked.failures(since),
      this.live(from, to),
    ]);

    const daily = new Map<string, UsageDay>(
      UtcDays.range(from, to).map((date) => [
        date,
        { date, spendUsd: 0, requests: 0, inputTokens: 0, outputTokens: 0, spendByModel: {} },
      ]),
    );
    const models = new Map<string, OpenAiUsageView["models"][number]>();
    const model = (name: string) => {
      const row = models.get(name) ?? { model: name, spendUsd: 0, requests: 0, inputTokens: 0, outputTokens: 0 };
      models.set(name, row);
      return row;
    };
    const projectSpend = new Map<string, number>();
    for (const r of costRows) {
      const day = daily.get(r.date);
      const name = OpenAiUsageService.modelOf(r.lineItem);
      if (day) {
        day.spendUsd += r.amountUsd;
        day.spendByModel[name] = (day.spendByModel[name] ?? 0) + r.amountUsd;
      }
      model(name).spendUsd += r.amountUsd;
      if (r.projectId) projectSpend.set(r.projectId, (projectSpend.get(r.projectId) ?? 0) + r.amountUsd);
    }

    const keyUse = new Map<string, { requests: number; inputTokens: number; outputTokens: number }>();
    const projectRequests = new Map<string, number>();
    let cachedTokens = 0;
    for (const u of live.usage) {
      const day = daily.get(UtcDays.of(new Date(u.startTime * 1000)));
      if (day) {
        day.requests += u.requests;
        day.inputTokens += u.inputTokens;
        day.outputTokens += u.outputTokens;
      }
      cachedTokens += u.cachedTokens;
      if (u.model) {
        // usage names a dated snapshot ("gpt-5-mini-2025-08-07"); costs name the model
        const m = model(OpenAiUsageService.baseModel(u.model, models));
        m.requests += u.requests;
        m.inputTokens += u.inputTokens;
        m.outputTokens += u.outputTokens;
      }
      if (u.apiKeyId) {
        const k = keyUse.get(u.apiKeyId) ?? { requests: 0, inputTokens: 0, outputTokens: 0 };
        k.requests += u.requests;
        k.inputTokens += u.inputTokens;
        k.outputTokens += u.outputTokens;
        keyUse.set(u.apiKeyId, k);
      }
      if (u.projectId) projectRequests.set(u.projectId, (projectRequests.get(u.projectId) ?? 0) + u.requests);
    }

    const projectName = new Map(live.projects.map((p) => [p.id, p.name]));
    const knownKeys = new Set(live.keys.map((k) => k.id));
    const apiKeys: OpenAiUsageView["apiKeys"] = [
      ...live.keys.map((k) => ({
        id: k.id,
        name: k.name,
        redactedValue: k.redactedValue,
        project: projectName.get(k.projectId) ?? k.projectId,
        owner: k.owner,
        createdAt: k.createdAt,
        lastUsedAt: k.lastUsedAt,
        ...(keyUse.get(k.id) ?? { requests: 0, inputTokens: 0, outputTokens: 0 }),
      })),
      // keys that made calls but are gone now (deleted or in a project we can't list)
      ...[...keyUse]
        .filter(([id]) => !knownKeys.has(id))
        .map(([id, use]) => ({
          id,
          name: "Deleted or unknown key",
          redactedValue: id,
          project: "-",
          owner: null,
          createdAt: null,
          lastUsedAt: null,
          ...use,
        })),
    ].sort((a, b) => b.requests - a.requests || (b.lastUsedAt?.getTime() ?? 0) - (a.lastUsedAt?.getTime() ?? 0));

    const projectIds = new Set([...live.projects.map((p) => p.id), ...projectSpend.keys(), ...projectRequests.keys()]);
    const projects = [...projectIds]
      .map((id) => {
        const p = live.projects.find((x) => x.id === id);
        return {
          id,
          name: p?.name ?? id,
          status: p?.status ?? "unknown",
          spendUsd: round(projectSpend.get(id) ?? 0),
          requests: projectRequests.get(id) ?? 0,
        };
      })
      .sort((a, b) => b.spendUsd - a.spendUsd || b.requests - a.requests);

    const dailyRows = [...daily.values()].map((d) => ({
      ...d,
      spendUsd: round(d.spendUsd),
      spendByModel: Object.fromEntries(Object.entries(d.spendByModel).map(([m, v]) => [m, round(v)])),
    }));
    const modelRows = [...models.values()]
      .map((m) => ({ ...m, spendUsd: round(m.spendUsd) }))
      .sort((a, b) => b.spendUsd - a.spendUsd || b.requests - a.requests);

    return {
      configured: this.api !== null,
      from,
      to,
      usageError: live.error,
      totals: {
        spendUsd: round(dailyRows.reduce((s, d) => s + d.spendUsd, 0)),
        requests: dailyRows.reduce((s, d) => s + d.requests, 0),
        inputTokens: dailyRows.reduce((s, d) => s + d.inputTokens, 0),
        outputTokens: dailyRows.reduce((s, d) => s + d.outputTokens, 0),
        cachedTokens,
        calls: services.reduce((s, r) => s + r.calls, 0),
        failedCalls: services.reduce((s, r) => s + r.failed, 0),
      },
      daily: dailyRows,
      models: modelRows,
      apiKeys,
      projects,
      services: services.map((s) => ({ ...s, costUsd: round(s.costUsd) })),
      failures,
    };
  }

  /** OpenAI's usage, projects and keys; on any OpenAI error, nothing from it and the reason. */
  private async live(from: string, to: string) {
    const empty = { usage: [], projects: [], keys: [], error: null as string | null };
    if (!this.api) return empty;
    try {
      const [usage, projects] = await Promise.all([
        this.api.usage(UtcDays.unix(from), UtcDays.unix(UtcDays.add(to, 1))),
        this.api.projects(),
      ]);
      const keys = (
        await Promise.all(projects.filter((p) => p.status !== "archived").map((p) => this.api!.apiKeys(p.id)))
      ).flat();
      return { usage, projects, keys, error: null };
    } catch (err) {
      const code = (err as { code?: string }).code ?? "OPENAI_USAGE_FAILED";
      this.logger.warn({ err }, "OpenAI usage could not be read");
      return { ...empty, error: code };
    }
  }

  /** "gpt-6.1-terra, cached input" → "gpt-6.1-terra" */
  static modelOf(lineItem: string): string {
    return lineItem.split(",")[0]!.trim() || "other";
  }

  /** A dated snapshot name folded into the model name the costs use, when that model is known. */
  private static baseModel(name: string, known: Map<string, unknown>): string {
    if (known.has(name)) return name;
    const base = name.replace(/-\d{4}-\d{2}-\d{2}$/, "");
    return known.has(base) ? base : name;
  }
}
