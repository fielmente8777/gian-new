import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import express from "express";
import mongoose from "mongoose";
import { pino } from "pino";

import { OpenAiAdsApiClient } from "../../../integrations/openai-ads/openai-ads-api.client.js";
import { openAiAdsConfig } from "../../../integrations/openai-ads/openai-ads.config.js";
import { Env } from "../../../config/env.js";
import { ErrorHandler } from "../../../shared/middlewares/error-handler.middleware.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import { ChatGptAdsModule } from "../chatgpt-ads.module.js";
import { FakeOpenAi } from "./fakes.js";

// The whole module as the dashboard calls it, HTTP to MongoDB (local only, see repositories.mongo.test.ts)
const URI = process.env.TEST_MONGO_URI;
const skip = !URI || !/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(URI) ? "no local TEST_MONGO_URI" : false;
const KEY = "sk-svcacct-hotel-one-AAAAAAAAAAAA1234";
const TODAY = OpenAiAdsApiClient.dayOf(new Date(), "Asia/Kolkata");

describe("chatgpt ads over HTTP", { skip }, () => {
  const openAi = new FakeOpenAi();
  openAi.accounts.set(KEY, {
    id: "adacct_lake",
    ads: [
      { campaign: "cmpn_1", adGroup: "adgrp_1", ad: "ad_1", date: TODAY, impressions: 1000, clicks: 40, spend: 400.5 },
    ],
  });
  let server: Server;
  let module: ChatGptAdsModule;

  /** signed in as the client named in the x-client header */
  const auth = {
    require: () => (req: express.Request, _res: express.Response, next: express.NextFunction) => {
      const ndid = String(req.headers["x-client"]);
      req.auth = {
        ndid,
        userId: "u1",
        email: "o@h.com",
        isAdmin: true,
        actor: null,
        canOpenProperty: () => true,
      } as never;
      next();
    },
  } as unknown as AuthenticateMiddleware;

  const call = async (method: string, path: string, body?: object, client = "lake") => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/chatgpt-ads${path}`, {
      method,
      headers: { "content-type": "application/json", "x-client": client },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    assert.ok(!text.includes(KEY) && !text.includes("keySealed"), `${method} ${path} shows the key`);
    return { status: res.status, body: JSON.parse(text) as { data: any; error: any } };
  };

  before(async () => {
    await mongoose.connect(URI!, { dbName: `chatgpt_ads_http_${Date.now()}`, serverSelectionTimeoutMS: 5000 });
    const { config } = Env.validate(
      { config: openAiAdsConfig },
      { CHATGPT_ADS_KEY_SECRET: "0123456789abcdef0123456789abcdef" },
    );
    module = new ChatGptAdsModule({
      config,
      logger: pino({ level: "silent" }),
      auth,
      properties: async (ndid) => (ndid === "lake" ? ["h1"] : ["r1"]),
      schedule: true,
      api: new OpenAiAdsApiClient({ timeoutMs: 1000, retryWaitsMs: [] }, openAi.fetch),
    });
    await module.init();
    const app = express().use(express.json()).use("/api/v1", module.router).use(new ErrorHandler().handle);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
  });
  after(async () => {
    await module.shutdown();
    await new Promise((resolve) => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  it("connects, syncs by itself, reports, and forgets everything on disconnect", async () => {
    assert.equal((await call("GET", "/status?hid=h1")).body.data.connected, false);

    const wrong = await call("POST", "/connect", { hid: "h1", apiKey: "sk-proj-wrong-DDDDDDDDDDDDDDDD" });
    assert.deepEqual(
      [wrong.status, wrong.body.error.code, wrong.body.error.details[0].field],
      [422, "CHATGPT_ADS_REFUSED", "KEY_INVALID"],
    );
    assert.equal((await call("POST", "/connect", { hid: "h1", apiKey: "short" })).status, 400);

    const connected = await call("POST", "/connect", { hid: "h1", apiKey: KEY });
    assert.equal(connected.status, 200);
    assert.equal(connected.body.data.account.keyHint, "1234");

    // the worker was woken by the connect: follow it as the dashboard does
    let account: any;
    for (let i = 0; i < 50 && account?.lastSync?.status !== "done"; i++) {
      await new Promise((r) => setTimeout(r, 100));
      account = (await call("GET", "/status?hid=h1")).body.data.accounts[0];
      assert.notEqual(account.lastSync?.status, "failed", account.lastSync?.error);
    }
    assert.equal(account.lastSync.status, "done");

    const path = `/accounts/adacct_lake/report?startDate=${TODAY}&endDate=${TODAY}`;
    const report = await call("GET", path);
    assert.equal(report.body.data.totals.cost, 400.5);
    assert.equal(report.body.data.children.rows[0].name, "name of cmpn_1");
    assert.equal((await call("GET", `${path}&level=adgroup&entityId=adgrp_1`)).body.data.children.rows[0].id, "ad_1");
    assert.equal((await call("GET", `${path}&level=campaign`)).status, 400);
    assert.equal((await call("GET", path, undefined, "rival")).status, 404);
    assert.equal((await call("POST", "/connect", { apiKey: KEY }, "rival")).status, 409);

    assert.deepEqual((await call("POST", "/sync/on-open", { hid: "h1" })).body.data.runs, []);
    assert.equal((await call("POST", "/sync", { accountId: "adacct_lake" })).status, 202);

    assert.equal((await call("DELETE", "/accounts/adacct_lake", undefined, "rival")).status, 404);
    assert.equal((await call("DELETE", "/accounts/adacct_lake")).status, 200);
    assert.equal((await call("GET", "/status?hid=h1")).body.data.connected, false);
    for (const name of ["chatgpt_ads_links", "chatgpt_ads_items", "chatgpt_ads_daily"])
      assert.equal(await mongoose.connection.collection(name).countDocuments({}), 0, name);
  });
});
