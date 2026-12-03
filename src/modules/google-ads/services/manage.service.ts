import type { GoogleAdsApi, AdsCallAuth } from "../../../integrations/google-ads/google-ads-api.client.js";
import { GoogleAdsApiError } from "../../../integrations/google-ads/google-ads-api.error.js";
import {
  GoogleAdsAccountNotFoundError,
  GoogleAdsConnectionNotFoundError,
  GoogleAdsInvalidChangeError,
  GoogleAdsRefusedError,
  GoogleAdsTooManyChangesError,
} from "../errors/google-ads.errors.js";
import type { AdsDataStore } from "../types/ads-data.types.js";
import type { AccountLink, BreakdownLevel, ChangeLog, ConnectionStore } from "../types/google-ads.types.js";
import { Gaql } from "./gaql.js";
import type { GoogleAccess } from "./google-access.js";

const HOURLY_LIMIT = 40;
const MAX_DAILY_BUDGET = 1_000_000;
const MAX_IDS = 50;
const digits = (v: unknown) => /^\d{1,20}$/.test(String(v ?? ""));

/** Who makes a change, and from which screen. */
export interface ChangeBy {
  email: string | null;
  via: "dashboard" | "admin";
}

export interface NewSearchCampaign {
  name: string;
  /** in the account's currency */
  dailyBudget: number;
  locationIds: string[];
  languageId?: string;
  bidding: "clicks" | "conversions";
  finalUrl: string;
  keywords: { text: string; match: "BROAD" | "PHRASE" | "EXACT" }[];
  headlines: string[];
  descriptions: string[];
  adGroupName?: string;
}

/**
 * Changes to Google Ads from our screens (the hotel's Google Ads page and the admin console),
 * through the sign-in the account is linked with:
 *  - setStatus: pause / resume campaigns, ad groups or ads;
 *  - setBudget: a campaign's own daily budget (a budget shared by several campaigns is refused);
 *  - createSearchCampaign: budget, campaign, locations, language, an ad group, keywords and a
 *    responsive search ad in ONE request (all or nothing), created PAUSED;
 *  - canEdit: Google checks a harmless change without making it (validate only).
 * Every change is logged (google_ads_changes) with who made it, ok or Google's reason, and the
 * stored copy is updated at once. At most 40 changes per account per hour.
 */
export class ManageService {
  constructor(
    private readonly google: GoogleAccess,
    private readonly connections: ConnectionStore,
    private readonly data: AdsDataStore,
    private readonly log: ChangeLog,
  ) {}

  async canEdit(link: AccountLink): Promise<{ canManage: boolean; reason: string | null; problem: string | null }> {
    const scope = { ndid: link.ndid, accountIds: [link.customerId] };
    const first = (await this.data.campaigns(scope, link.customerId, { page: 1, limit: 1, status: "active" })).items[0];
    if (!first) return { canManage: true, reason: null, problem: null };
    try {
      await this.call(link, (api, auth) =>
        api.mutate(
          auth,
          link.customerId,
          [ManageService.statusOperation(link.customerId, "campaign", { id: first.campaignId }, "PAUSED")],
          { validateOnly: true },
        ),
      );
      return { canManage: true, reason: null, problem: null };
    } catch (err) {
      const refused = err instanceof GoogleAdsRefusedError ? err : null;
      return {
        canManage: false,
        reason: refused?.message ?? GoogleAdsApiError.words(err),
        problem: refused?.details?.[0]?.field ?? null,
      };
    }
  }

  async setStatus(
    link: AccountLink,
    by: ChangeBy,
    level: BreakdownLevel,
    rawIds: string[],
    status: "ENABLED" | "PAUSED",
  ): Promise<{ changed: number }> {
    const ids = [...new Set(rawIds.map(String))].filter(digits).slice(0, MAX_IDS);
    if (!ids.length) throw new GoogleAdsInvalidChangeError("Nothing to change.");
    const scope = { ndid: link.ndid, accountIds: [link.customerId] };
    const own = await this.data.owned(scope, link.customerId, level, ids);
    if (own.length !== ids.length)
      throw new GoogleAdsAccountNotFoundError("Some of these items are not in this account. Sync and try again.");
    await this.guardRate(link.customerId);
    const action = status === "ENABLED" ? "resume" : "pause";
    try {
      await this.call(link, (api, auth) =>
        api.mutate(
          auth,
          link.customerId,
          own.map((item) => ManageService.statusOperation(link.customerId, level, item, status)),
        ),
      );
    } catch (err) {
      await this.log.add({
        ndid: link.ndid,
        accountId: link.customerId,
        by: by.email,
        via: by.via,
        action,
        level,
        ids,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
    await this.data.setStatus(link.ndid, link.customerId, level, ids, status);
    await this.log.add({
      ndid: link.ndid,
      accountId: link.customerId,
      by: by.email,
      via: by.via,
      action,
      level,
      ids,
      ok: true,
    });
    return { changed: ids.length };
  }

  async setBudget(
    link: AccountLink,
    by: ChangeBy,
    campaignId: string,
    dailyBudget: number,
  ): Promise<{ dailyBudget: number }> {
    const amount = Math.round(Number(dailyBudget) * 100) / 100;
    if (!digits(campaignId)) throw new GoogleAdsInvalidChangeError("Invalid campaign.");
    if (!(amount > 0) || amount > MAX_DAILY_BUDGET)
      throw new GoogleAdsInvalidChangeError("Enter a daily budget above 0.");
    const scope = { ndid: link.ndid, accountIds: [link.customerId] };
    if (!(await this.data.owned(scope, link.customerId, "campaign", [campaignId])).length) {
      throw new GoogleAdsAccountNotFoundError("This campaign is not in this account. Sync and try again.");
    }
    await this.guardRate(link.customerId);
    let before: number | null = null;
    try {
      await this.call(link, async (api, auth) => {
        const [row] = await api.search(auth, link.customerId, Gaql.budgetOf(campaignId));
        const resourceName = Gaql.str(Gaql.get(row, "campaignBudget.resourceName"));
        if (!resourceName) throw new GoogleAdsInvalidChangeError("This campaign has no budget of its own.");
        if (Gaql.bool(Gaql.get(row, "campaignBudget.explicitlyShared"))) {
          throw new GoogleAdsInvalidChangeError(
            "This campaign uses a budget shared with other campaigns. Change shared budgets in Google Ads.",
          );
        }
        before = (Gaql.num(Gaql.get(row, "campaignBudget.amountMicros")) ?? 0) / 1_000_000;
        await api.mutate(auth, link.customerId, [
          {
            campaignBudgetOperation: {
              update: { resourceName, amountMicros: String(Math.round(amount * 1_000_000)) },
              updateMask: "amountMicros",
            },
          },
        ]);
      });
    } catch (err) {
      if (!(err instanceof GoogleAdsInvalidChangeError)) {
        await this.log.add({
          ndid: link.ndid,
          accountId: link.customerId,
          by: by.email,
          via: by.via,
          action: "budget",
          level: "campaign",
          ids: [campaignId],
          after: amount,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      throw err;
    }
    await this.data.setBudget(link.ndid, link.customerId, campaignId, amount);
    await this.log.add({
      ndid: link.ndid,
      accountId: link.customerId,
      by: by.email,
      via: by.via,
      action: "budget",
      level: "campaign",
      ids: [campaignId],
      before,
      after: amount,
      ok: true,
    });
    return { dailyBudget: amount };
  }

  async findLocations(
    link: AccountLink,
    text: string,
  ): Promise<{ id: string; name: string; type: string; country: string }[]> {
    if (
      String(text ?? "")
        .replace(/['"\\%_]/g, "")
        .trim().length < 2
    )
      return [];
    const rows = await this.call(link, (api, auth) =>
      api.search(auth, link.customerId, Gaql.locations(text), { maxRows: 15 }),
    );
    return rows
      .map((r) => ({
        id: Gaql.id(Gaql.get(r, "geoTargetConstant.id")) ?? "",
        name: Gaql.str(Gaql.get(r, "geoTargetConstant.canonicalName")) ?? "",
        type: Gaql.str(Gaql.get(r, "geoTargetConstant.targetType")) ?? "",
        country: Gaql.str(Gaql.get(r, "geoTargetConstant.countryCode")) ?? "",
      }))
      .filter((l) => l.id);
  }

  /** The list of problems with a new campaign (empty = fine). */
  static problems(c: NewSearchCampaign): string[] {
    const p: string[] = [];
    if (!c.name?.trim() || c.name.trim().length > 120) p.push("Give the campaign a name (up to 120 characters).");
    if (!(c.dailyBudget > 0) || c.dailyBudget > MAX_DAILY_BUDGET) p.push("Enter a daily budget above 0.");
    if (!c.locationIds?.length || c.locationIds.length > 20 || !c.locationIds.every(digits))
      p.push("Pick 1 to 20 locations.");
    try {
      if (!["http:", "https:"].includes(new URL(c.finalUrl).protocol)) throw new Error();
    } catch {
      p.push("Enter the full website address the ad opens (https://…).");
    }
    const kw = (c.keywords ?? []).filter((k) => k.text?.trim());
    if (!kw.length || kw.length > 50) p.push("Add 1 to 50 keywords.");
    if (kw.some((k) => k.text.trim().length > 80)) p.push("A keyword can be up to 80 characters.");
    const h = (c.headlines ?? []).map((x) => x.trim()).filter(Boolean);
    if (h.length < 3 || h.length > 15) p.push("Write 3 to 15 headlines.");
    if (h.some((x) => x.length > 30)) p.push("A headline can be up to 30 characters.");
    if (new Set(h.map((x) => x.toLowerCase())).size !== h.length) p.push("Headlines must all be different.");
    const d = (c.descriptions ?? []).map((x) => x.trim()).filter(Boolean);
    if (d.length < 2 || d.length > 4) p.push("Write 2 to 4 descriptions.");
    if (d.some((x) => x.length > 90)) p.push("A description can be up to 90 characters.");
    return p;
  }

  async createSearchCampaign(
    link: AccountLink,
    by: ChangeBy,
    c: NewSearchCampaign,
    validateOnly: boolean,
  ): Promise<{ campaignId: string | null; validated: boolean }> {
    const problems = ManageService.problems(c);
    if (problems.length) throw new GoogleAdsInvalidChangeError(problems.join(" "));
    if (!validateOnly) await this.guardRate(link.customerId);
    const cid = link.customerId;
    const name = c.name.trim();
    const budgetRn = `customers/${cid}/campaignBudgets/-1`;
    const campaignRn = `customers/${cid}/campaigns/-2`;
    const adGroupRn = `customers/${cid}/adGroups/-3`;
    const operations: Record<string, unknown>[] = [
      {
        campaignBudgetOperation: {
          create: {
            resourceName: budgetRn,
            name: `${name} budget ${Date.now()}`,
            deliveryMethod: "STANDARD",
            amountMicros: String(Math.round(c.dailyBudget * 1_000_000)),
            explicitlyShared: false,
          },
        },
      },
      {
        campaignOperation: {
          create: {
            resourceName: campaignRn,
            name,
            advertisingChannelType: "SEARCH",
            status: "PAUSED",
            campaignBudget: budgetRn,
            ...(c.bidding === "conversions" ? { maximizeConversions: {} } : { targetSpend: {} }),
            networkSettings: {
              targetGoogleSearch: true,
              targetSearchNetwork: false,
              targetContentNetwork: false,
              targetPartnerSearchNetwork: false,
            },
            containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
          },
        },
      },
      ...c.locationIds.map((id) => ({
        campaignCriterionOperation: {
          create: { campaign: campaignRn, location: { geoTargetConstant: `geoTargetConstants/${id}` } },
        },
      })),
      {
        campaignCriterionOperation: {
          create: {
            campaign: campaignRn,
            language: { languageConstant: `languageConstants/${digits(c.languageId) ? c.languageId : "1000"}` },
          },
        },
      },
      {
        adGroupOperation: {
          create: {
            resourceName: adGroupRn,
            name: (c.adGroupName?.trim() || `${name} - ad group`).slice(0, 255),
            campaign: campaignRn,
            status: "ENABLED",
            type: "SEARCH_STANDARD",
          },
        },
      },
      ...c.keywords
        .filter((k) => k.text?.trim())
        .map((k) => ({
          adGroupCriterionOperation: {
            create: {
              adGroup: adGroupRn,
              status: "ENABLED",
              keyword: {
                text: k.text.trim(),
                matchType: ["BROAD", "PHRASE", "EXACT"].includes(k.match) ? k.match : "PHRASE",
              },
            },
          },
        })),
      {
        adGroupAdOperation: {
          create: {
            adGroup: adGroupRn,
            status: "ENABLED",
            ad: {
              finalUrls: [c.finalUrl.trim()],
              responsiveSearchAd: {
                headlines: c.headlines
                  .map((t) => t.trim())
                  .filter(Boolean)
                  .map((text) => ({ text })),
                descriptions: c.descriptions
                  .map((t) => t.trim())
                  .filter(Boolean)
                  .map((text) => ({ text })),
              },
            },
          },
        },
      },
    ];

    let answer;
    try {
      answer = await this.call(link, (api, auth) => api.mutate(auth, cid, operations, { validateOnly }));
    } catch (err) {
      if (!validateOnly) {
        await this.log.add({
          ndid: link.ndid,
          accountId: cid,
          by: by.email,
          via: by.via,
          action: "create_campaign",
          level: "campaign",
          ids: [],
          after: { name },
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      throw err;
    }
    if (validateOnly) return { campaignId: null, validated: true };
    const campaignId =
      answer.mutateOperationResponses
        .map((r) => r.campaignResult?.resourceName)
        .find((n): n is string => Boolean(n))
        ?.split("/")
        .pop() ?? null;
    if (campaignId) {
      await this.data.saveNewCampaign(link.ndid, cid, {
        campaignId,
        name,
        status: "PAUSED",
        channelType: "SEARCH",
        biddingStrategy: c.bidding === "conversions" ? "MAXIMIZE_CONVERSIONS" : "TARGET_SPEND",
        budget: c.dailyBudget,
      });
    }
    await this.log.add({
      ndid: link.ndid,
      accountId: cid,
      by: by.email,
      via: by.via,
      action: "create_campaign",
      level: "campaign",
      ids: campaignId ? [campaignId] : [],
      after: { name, dailyBudget: c.dailyBudget },
      ok: true,
    });
    return { campaignId, validated: true };
  }

  async changes(filter: { ndid?: string; accountId?: string }, limit = 20) {
    return this.log.recent(filter, limit);
  }

  /** Runs `work` with the link's sign-in; Google's refusals become GoogleAdsRefusedError. */
  async call<T>(link: AccountLink, work: (api: GoogleAdsApi, auth: AdsCallAuth) => Promise<T>): Promise<T> {
    const connection = await this.connections.findById(link.connectionId);
    if (!connection || connection.status === "revoked") throw new GoogleAdsConnectionNotFoundError();
    try {
      return await this.google.use(connection, link.loginCustomerId, work);
    } catch (err) {
      throw GoogleAdsRefusedError.wrap(err);
    }
  }

  private async guardRate(accountId: string): Promise<void> {
    if ((await this.log.countSince(accountId, new Date(Date.now() - 3_600_000))) >= HOURLY_LIMIT) {
      throw new GoogleAdsTooManyChangesError();
    }
  }

  private static statusOperation(
    cid: string,
    level: BreakdownLevel,
    item: { id: string; adGroupId?: string },
    status: string,
  ): Record<string, unknown> {
    if (level === "campaign") {
      return {
        campaignOperation: {
          update: { resourceName: `customers/${cid}/campaigns/${item.id}`, status },
          updateMask: "status",
        },
      };
    }
    if (level === "adgroup") {
      return {
        adGroupOperation: {
          update: { resourceName: `customers/${cid}/adGroups/${item.id}`, status },
          updateMask: "status",
        },
      };
    }
    return {
      adGroupAdOperation: {
        update: { resourceName: `customers/${cid}/adGroupAds/${item.adGroupId}~${item.id}`, status },
        updateMask: "status",
      },
    };
  }
}
