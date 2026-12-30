import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ViewerAccessPolicy } from "../services/viewer-access.policy.js";

const policy = new ViewerAccessPolicy();
const decide = (service: string, method: string, path: string) => policy.decide(service, method, ViewerAccessPolicy.clean(path));

describe("view-only access policy", () => {
  it("lets every ordinary read through", () => {
    assert.equal(decide("node", "GET", "/api/v1/leads/get").allowed, true);
    assert.equal(decide("node", "GET", "/api/v1/call/getall").allowed, true);
    assert.equal(decide("core", "GET", "/eazotel/getuser/abc.def.ghi").allowed, true);
    assert.equal(decide("node", "HEAD", "/api/v1/leads/get").allowed, true);
  });

  it("refuses every change", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      assert.deepEqual(decide("node", method, "/api/v1/leads/123/update"), { allowed: false, reason: "method" });
      assert.deepEqual(decide("core", method, "/eazotel/addcontacts"), { allowed: false, reason: "method" });
    }
    assert.equal(decide("core", "POST", "/user/create/token").allowed, false);
    assert.equal(decide("core", "POST", "/eazotel/delete-multiple-contact-queries").allowed, false);
  });

  it("allows the reads that use POST, and the export code", () => {
    assert.equal(decide("core", "POST", "/inventory/getinventory/all/nextprev/tok/11111111").allowed, true);
    assert.equal(decide("core", "POST", "/razorpay/v1/payments").allowed, true);
    assert.equal(decide("node", "POST", "/api/v1/reports/parts").allowed, true);
    assert.equal(decide("node", "POST", "/api/v1/otp/send-otp").allowed, true);
    assert.equal(decide("node", "POST", "/api/v1/otp/verify-otp").allowed, true);
    // a neighbour of an allowed path is not allowed
    assert.equal(decide("node", "POST", "/api/v1/reports/reports").allowed, false);
  });

  it("refuses GET routes that change data or belong to sign-in and notifications", () => {
    for (const path of [
      "/api/v1/call/import",
      "/api/v1/google-ads/sync",
      "/api/v1/gmail/connect",
      "/api/v1/auth/meta/start",
      "/api/v1/notifications",
      "/api/v1/notifications/unread-count",
      "/api/v1/fcm/device",
      "/api/v1/admin/anything",
    ]) {
      assert.deepEqual(decide("node", "GET", path), { allowed: false, reason: "path" }, path);
    }
    assert.equal(decide("core", "GET", "/eazotel/update-all-query").allowed, false);
    assert.equal(decide("core", "GET", "/google/callback").allowed, false);
  });

  it("can't be tricked by case, slashes, dot-segments or encoded dots", () => {
    for (const path of [
      "/API/V1/CALL/IMPORT",
      "/api/v1/call/import/",
      "//api/v1//call///import",
      "/api/v1/leads/../call/import",
      "/api/v1/leads/%2e%2e/call/import",
      "/api/v1/./call/import",
    ]) {
      assert.equal(decide("node", "GET", path).allowed, false, path);
    }
    // a "read" POST that resolves to somewhere else is not a read
    assert.equal(decide("node", "POST", "/api/v1/reports/parts/../../leads/1/update").allowed, false);
  });

  it("only knows nexon, gian and gian-new's Google Ads reads", () => {
    assert.deepEqual(decide("grm", "GET", "/api/getrequest"), { allowed: false, reason: "service" });
    assert.deepEqual(decide("app", "GET", "/api/v1/billing"), { allowed: false, reason: "path" });
    assert.deepEqual(decide("app", "GET", "/api/v1/google-ads/metrics/summary/123"), { allowed: true });
    for (const path of ["/api/v1/google-ads/connections/abc/accounts", "/api/v1/google-ads/oauth/callback", "/api/v1/google-ads/sync/runs/x"]) {
      assert.equal(decide("app", "GET", path).allowed, false, path);
    }
    assert.equal(decide("app", "POST", "/api/v1/google-ads/sync").allowed, false);
    // ChatGPT Ads: the numbers, never the key or a sync
    for (const path of ["/api/v1/chatgpt-ads/status", "/api/v1/chatgpt-ads/accounts/adacct_1/report"]) {
      assert.deepEqual(decide("app", "GET", path), { allowed: true }, path);
    }
    assert.equal(decide("app", "GET", "/api/v1/chatgpt-ads/sync/on-open").allowed, false);
    for (const [method, path] of [["POST", "/connect"], ["POST", "/sync"], ["DELETE", "/accounts/adacct_1"]] as const) {
      assert.equal(decide("app", method, `/api/v1/chatgpt-ads${path}`).allowed, false, path);
    }
    // the booking pages moved from nexon: read, never changed
    for (const path of ["/api/v1/booking-desk/calendar", "/api/v1/booking-desk/bookings", "/api/v1/booking-desk/payments", "/api/v1/rooms", "/api/v1/front-desk/bookings"]) {
      assert.deepEqual(decide("app", "GET", path), { allowed: true }, path);
    }
    assert.equal(decide("app", "PATCH", "/api/v1/booking-desk/prices").allowed, false);
    assert.equal(decide("app", "POST", "/api/v1/booking-desk/bookings").allowed, false);
    assert.equal(decide("app", "GET", "/api/v1/booking-deskx").allowed, false);
    // Google Analytics and Search Console: the numbers, never the sign-in or the property list
    assert.deepEqual(decide("app", "GET", "/api/v1/google/analytics/overview"), { allowed: true });
    assert.deepEqual(decide("app", "GET", "/api/v1/google/analytics/connection"), { allowed: true });
    assert.deepEqual(decide("app", "GET", "/api/v1/google/search-console/queries"), { allowed: true });
    for (const path of ["/api/v1/google/oauth/callback", "/api/v1/google/analytics/properties", "/api/v1/googlex"]) {
      assert.deepEqual(decide("app", "GET", path), { allowed: false, reason: "path" }, path);
    }
    for (const method of ["POST", "PUT", "DELETE"]) {
      assert.equal(decide("app", method, "/api/v1/google/analytics/connection").allowed, false);
    }
    assert.equal(ViewerAccessPolicy.areaOf("app", "/api/v1/google/analytics/geo"), "analytics");
    assert.equal(decide("app", "POST", "/api/v1/google-ads/manage/status").allowed, false);
  });
});

describe("view-only access policy: encoded paths", () => {
  it("refuses encoded slashes, backslashes and dots, which a backend may decode differently", () => {
    for (const path of ["/api/v1/leads/..%2Fcall/import", "/api/v1/leads%2f..%2fcall%2fimport", "/api/v1/leads/%5c..", "/eazotel/update-all-q%75ery"]) {
      assert.equal(decide(path.startsWith("/eazotel") ? "core" : "node", "GET", path).allowed, false, path);
    }
  });

  it("still allows ordinary encoded text in a read", () => {
    assert.equal(decide("node", "GET", "/api/v1/leads/get/Ravi%20Kumar").allowed, true);
  });
});
