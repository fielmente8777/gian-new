import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { GoogleAdsApiError } from "../../../integrations/google-ads/google-ads-api.error.js";
import { InsightsGaql } from "../services/insights-gaql.js";
import { InsightsService } from "../services/insights.service.js";
import { InsightsSync } from "../services/insights-sync.js";
import type { ReadScope } from "../types/ads-data.types.js";
import type { AccountLink } from "../types/google-ads.types.js";
import type {
  CampaignDetails,
  InsightFilter,
  InsightReport,
  InsightRow,
  InsightsStore,
} from "../types/insights.types.js";
import { FakeGoogle } from "./fakes.js";

/** Records what the insights sync saves. */
class InMemoryInsights implements InsightsStore {
  saved = new Map<InsightReport, InsightRow[]>();
  details: CampaignDetails[] = [];
  reads: { report: string; filter: InsightFilter }[] = [];

  async replace(_n: string, _c: string, report: InsightReport, _r: unknown, rows: InsightRow[]) {
    this.saved.set(report, rows);
    return rows.length;
  }
  async writeCampaignDetails(_n: string, _c: string, rows: CampaignDetails[]) {
    this.details.push(...rows);
  }
  async table(_s: ReadScope, report: InsightReport, filter: InsightFilter) {
    this.reads.push({ report, filter });
    return { rows: [], truncated: false };
  }
  async hours(_s: ReadScope, filter: InsightFilter) {
    this.reads.push({ report: "hour", filter });
    return { hours: [], days: [] };
  }
  async overview(_s: ReadScope, filter: InsightFilter) {
    this.reads.push({ report: "overview", filter });
    return {
      allConversions: 0,
      allConversionsValue: 0,
      viewThroughConversions: 0,
      interactions: 0,
      topImpressionRate: null,
      absoluteTopImpressionRate: null,
      impressionShare: null,
    };
  }
  async synced() {
    return true;
  }
}

const link = {
  customerId: "5579949329",
  ndid: "spa",
  hid: "1",
  connectionId: "c1",
  loginCustomerId: "1859560535",
} as AccountLink;
const auth = { accessToken: "t", loginCustomerId: "1859560535" };
const beat = async () => {};

describe("google ads insights: reading Google's rows", () => {
  it("reads keyword, search term, age, hour and network rows", () => {
    const keyword = InsightsGaql.row("keyword", {
      campaign: { id: "11" },
      adGroup: { id: "22" },
      adGroupCriterion: { criterionId: "33", keyword: { text: "hotel in mussoorie", matchType: "PHRASE" } },
      segments: { date: "2026-12-01" },
      metrics: { impressions: "100", clicks: "7", costMicros: "2500000", conversions: 1 },
    });
    assert.equal(keyword?.key, "22~33");
    assert.equal(keyword?.label, "hotel in mussoorie");
    assert.equal(keyword?.info?.matchType, "PHRASE");
    assert.equal(keyword?.cost, 2.5);
    assert.equal(keyword?.adGroupId, "22");

    const term = InsightsGaql.row("searchTerm", {
      campaign: { id: "11" },
      adGroup: { id: "22" },
      searchTermView: { searchTerm: "Best Hotel Mussoorie", status: "NONE" },
      segments: { date: "2026-12-01" },
      metrics: { impressions: "5" },
    });
    assert.equal(term?.key, "best hotel mussoorie");
    assert.equal(term?.label, "Best Hotel Mussoorie");

    const age = InsightsGaql.row("age", {
      campaign: { id: "11" },
      adGroupCriterion: { ageRange: { type: "AGE_RANGE_25_34" } },
      segments: { date: "2026-12-01" },
      metrics: { impressions: "5" },
    });
    assert.equal(age?.key, "AGE_RANGE_25_34");

    assert.equal(
      InsightsGaql.row("hour", { campaign: { id: "11" }, segments: { date: "2026-12-01", hour: 25 }, metrics: {} }),
      null,
      "an hour Google can't have is left out",
    );
    assert.equal(
      InsightsGaql.row("network", {
        campaign: { id: "11" },
        segments: { date: "2026-12-01", adNetworkType: "SEARCH_PARTNERS" },
        metrics: { impressions: "1" },
      })?.key,
      "SEARCH_PARTNERS",
    );
  });

  it("turns impression shares into counts that can be added up", () => {
    const row = InsightsGaql.row("share", {
      campaign: { id: "11" },
      segments: { date: "2026-12-01" },
      metrics: {
        impressions: "40",
        searchImpressionShare: 0.4,
        searchBudgetLostImpressionShare: 0.1,
        searchRankLostImpressionShare: 0.5,
        searchTopImpressionShare: 0.2,
      },
    });
    assert.equal(row?.eligibleImpressions, 100);
    assert.equal(row?.lostToBudget, 10);
    assert.equal(row?.lostToRank, 50);
    assert.equal(row?.topEligible, 20);
    assert.equal(
      InsightsGaql.row("share", { campaign: { id: "11" }, segments: { date: "2026-12-01" }, metrics: { impressions: "4" } }),
      null,
      "a day without a share is left out",
    );
  });

  it("puts only digits and dates into queries", () => {
    assert.throws(() => InsightsGaql.queries("keyword", "2026-12-01' OR 1=1", "2026-12-02", null));
    assert.throws(() => InsightsGaql.queries("keyword", "2026-12-01", "2026-12-02", "1 OR 1=1"));
    assert.throws(() => InsightsGaql.places(["abc"]));
    for (const report of ["hour", "network", "extras", "share", "conversionAction"] as const) {
      for (const q of InsightsGaql.queries(report, "2026-12-01", "2026-12-02", null)) {
        assert.ok(
          !q.startsWith("SELECT campaign.id, segments.date"),
          `${report} must not look like the daily numbers query`,
        );
      }
    }
    assert.equal(InsightsGaql.placeId("geoTargetConstants/1007768"), "1007768");
  });

  it("the places query selects campaign.status, which it is filtered on (Google refuses it otherwise)", () => {
    for (const q of InsightsGaql.queries("location", "2026-12-01", "2026-12-02", null)) {
      assert.match(q, /^SELECT [^]*campaign\.status[^]* FROM user_location_view/);
      assert.match(q, /campaign\.status != 'REMOVED'/);
    }
  });
});

describe("google ads insights: syncing", () => {
  it("saves each report, names places, and turns a refused report into a warning", async () => {
    const google = new FakeGoogle();
    const store = new InMemoryInsights();
    google.answers.push(
      {
        customerId: link.customerId,
        startsWith: "SELECT campaign.id, campaign.serving_status",
        rows: [{ campaign: { id: "11", servingStatus: "SERVING", optimizationScore: 0.81, startDateTime: "2026-01-05 00:00:00" } }],
      },
      {
        customerId: link.customerId,
        startsWith: "SELECT user_location_view.country_criterion_id, segments.geo_target_city",
        rows: [
          {
            campaign: { id: "11" },
            userLocationView: { countryCriterionId: "2356" },
            segments: { date: "2026-12-01", geoTargetCity: "geoTargetConstants/1007768" },
            metrics: { impressions: "9", clicks: "2" },
          },
        ],
      },
      {
        customerId: link.customerId,
        startsWith: "SELECT geo_target_constant.id",
        rows: [
          { geoTargetConstant: { id: "1007768", canonicalName: "Dehradun,Uttarakhand,India" } },
          { geoTargetConstant: { id: "2356", canonicalName: "India" } },
        ],
      },
      {
        customerId: link.customerId,
        startsWith: "SELECT search_term_view",
        rows: new GoogleAdsApiError(400, "INVALID_REQUEST", "not for this campaign type"),
      },
    );
    const outcome = await new InsightsSync(store).run(
      google,
      auth,
      link,
      { start: "2026-12-01", end: "2026-12-03", campaignId: null },
      beat,
    );
    assert.equal(store.details[0]?.servingStatus, "SERVING");
    assert.equal(store.details[0]?.startDate, "2026-01-05");
    assert.equal(store.saved.get("location")?.[0]?.label, "Dehradun,Uttarakhand,India");
    assert.equal(store.saved.has("searchTerm"), false, "a refused report keeps its old days");
    assert.equal(outcome.warnings.length, 1);
    assert.match(outcome.warnings[0]!, /^Search terms/);
    assert.equal(outcome.rows, 1);
  });

  it("a broken sign-in stops the run", async () => {
    const google = new FakeGoogle();
    google.answers.push({
      customerId: link.customerId,
      startsWith: "SELECT",
      rows: new GoogleAdsApiError(403, "ACCESS_LEVEL_TEST_ONLY", "only approved for use with test accounts"),
    });
    await assert.rejects(
      new InsightsSync(new InMemoryInsights()).run(
        google,
        auth,
        link,
        { start: "2026-12-01", end: "2026-12-03", campaignId: null },
        beat,
      ),
    );
  });
});

describe("google ads insights: reading", () => {
  const scope: ReadScope = { ndid: "spa", accountIds: [link.customerId] };

  it("campaign-only views are not read for an ad group", async () => {
    const store = new InMemoryInsights();
    const answer = await new InsightsService(store).read(scope, "hour", "adgroup", "22", "2026-12-01", "2026-12-31");
    assert.equal(answer.available, false);
    assert.equal(store.reads.length, 0);
    const keywords = await new InsightsService(store).read(scope, "keyword", "adgroup", "22", "2026-12-01", "2026-12-31");
    assert.equal(keywords.available, true);
    assert.deepEqual(store.reads[0]?.filter, { level: "adgroup", entityId: "22", start: "2026-12-01", end: "2026-12-31" });
  });

  it("overview reads the extras report", async () => {
    const store = new InMemoryInsights();
    const answer = await new InsightsService(store).read(scope, "overview", "account", link.customerId, "2026-12-31", "2026-12-01");
    assert.equal(answer.available, true);
    assert.equal(store.reads[0]?.report, "overview");
    assert.equal(answer.start, "2026-12-01", "a reversed range is put in order");
  });
});
