import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";

import express from "express";
import { pino } from "pino";

import { AppError } from "../../../shared/errors/app-error.js";
import { ErrorHandler } from "../../../shared/middlewares/error-handler.middleware.js";
import { AdminAppAssetsController } from "../../admin/controllers/admin-app-assets.controller.js";
import type { AdminAuthenticateMiddleware } from "../../admin/middlewares/admin-authenticate.middleware.js";
import { AdminAppAssetsRoutes } from "../../admin/routes/admin-app-assets.routes.js";
import { AdminAppAssetsService } from "../../admin/services/admin-app-assets.service.js";
import type { AdminRecord, NewAdminAuditEntry } from "../../admin/types/admin.types.js";
import { AppAssetsModule } from "../app-assets.module.js";
import { AppAssetsService } from "../services/app-assets.service.js";
import { AssetFile } from "../services/asset-file.js";
import type { AppAsset, AppAssetStore, NewAppAsset } from "../types/app-assets.types.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const SVG = `<?xml version="1.0"?>\n<!-- icon -->\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><defs><path id="a" d="M0 0h1"/></defs><g fill="url(#g)"><use xlink:href="#a"/></g></svg>\n`;

class MemoryAssets implements AppAssetStore {
  rows: AppAsset[] = [];
  async all(limit: number) {
    return [...this.rows].reverse().slice(0, limit);
  }
  async count() {
    return this.rows.length;
  }
  async findByKey(key: string) {
    return this.rows.find((r) => r.key === key) ?? null;
  }
  async insert(asset: NewAppAsset) {
    if (await this.findByKey(asset.key)) return null;
    const row = { ...asset, createdAt: new Date(), updatedAt: new Date() };
    this.rows.push(row);
    return row;
  }
  async update(key: string, changes: Partial<AppAsset>) {
    const i = this.rows.findIndex((r) => r.key === key);
    if (i < 0) return null;
    return (this.rows[i] = { ...this.rows[i]!, ...changes, updatedAt: new Date() });
  }
  async remove(key: string) {
    const row = await this.findByKey(key);
    this.rows = this.rows.filter((r) => r !== row);
    return row;
  }
}

const code = (expected: string) => (e: AppError) => e.code === expected;

describe("asset files", () => {
  it("takes the type from the bytes", () => {
    assert.equal(AssetFile.kindOf(PNG).ext, "png");
    assert.equal(AssetFile.kindOf(Buffer.from("GIF89a......")).ext, "gif");
    assert.equal(AssetFile.kindOf(Buffer.from(SVG)).type, "image/svg+xml");
    for (const other of ["hello", "<html><svg></svg></html>", "%PDF-1.7 ..."]) {
      assert.throws(() => AssetFile.kindOf(Buffer.from(other)), code("ASSET_TYPE_NOT_ALLOWED"));
    }
  });

  it("refuses an SVG that can run or load something", () => {
    const bad = [
      "<script>alert(1)</script>",
      '<rect onload="x()"/>',
      '<rect/onclick="x()"/>',
      '<a xlink:href="javascript:alert(1)"><rect/></a>',
      '<image href="https://evil.test/a.png"/>',
      "<image href=https://evil.test/a.png />",
      '<use href="data:image/svg+xml;base64,AAAA"/>',
      "<foreignObject><p/></foreignObject>",
      "<style>@import 'https://evil.test/a.css';</style>",
      '<rect style="fill:url(https://evil.test/a)"/>',
    ];
    for (const inside of bad) {
      assert.throws(() => AssetFile.kindOf(Buffer.from(`<svg>${inside}</svg>`)), code("ASSET_SVG_UNSAFE"), inside);
    }
    assert.throws(
      () => AssetFile.kindOf(Buffer.from('<svg xmlns="x"><!ENTITY a "b"></svg>')),
      code("ASSET_SVG_UNSAFE"),
    );
    AssetFile.kindOf(Buffer.from('<svg><image href="data:image/png;base64,AAAA"/></svg>'));
  });

  it("makes keys the app's code can use", () => {
    assert.equal(AppAssetsService.keyFor("  Home Banner (new) "), "home_banner_new");
    assert.equal(AppAssetsService.keyFor("Café-Icon"), "cafe_icon");
  });
});

describe("app assets over HTTP", () => {
  const logger = pino({ level: "silent" });
  const store = new MemoryAssets();
  const puts: { key: string; type: string }[] = [];
  const uploader = {
    putObject: async (key: string, _body: Buffer, type: string) => void puts.push({ key, type }),
    objectUrl: (key: string) => `https://s3.test/${key}`,
  };
  const config = { MEDIA_S3_REGION: "ap-south-1", MEDIA_MAX_IMAGE_MB: 1, MEDIA_PUBLIC_URL: "https://media.test/" };
  const module = new AppAssetsModule({ config, logger, overrides: { store, uploader } });
  const logged: NewAdminAuditEntry[] = [];
  const asked: string[] = [];
  const auth = {
    require: (permission: string) => {
      asked.push(permission);
      return (req: express.Request, _res: express.Response, next: express.NextFunction) => {
        req.admin = { id: "a1", email: "staff@eazotel.test" } as AdminRecord;
        next();
      };
    },
  } as unknown as AdminAuthenticateMiddleware;
  const service = new AdminAppAssetsService(module.port, { record: async (e) => void logged.push(e) });
  const app = express();
  app.use(express.json());
  app.use(module.router);
  app.use(new AdminAppAssetsRoutes(new AdminAppAssetsController(service), auth, module.port.maxBytes).router);
  app.use(new ErrorHandler().handle);
  const server = app.listen(0);
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = (method: string, path: string, body: Buffer | string, type = "image/png") =>
    fetch(`${base()}/admin/app-assets${path}`, {
      method,
      headers: { "content-type": type },
      body: new Uint8Array(Buffer.from(body)),
    });

  before(() => new Promise((resolve) => (server.listening ? resolve(null) : server.once("listening", resolve))));
  after(() => server.close());
  beforeEach(() => {
    store.rows = [];
    puts.length = logged.length = 0;
  });

  it("staff upload; the app gets key, name and link, not who added it", async () => {
    const res = await send("POST", "?name=Home%20Banner&kind=image", PNG);
    assert.equal(res.status, 201);
    const { data } = await json(res);
    assert.equal(data.key, "home_banner");
    assert.match(data.url, /^https:\/\/media\.test\/app-assets\/home_banner-[0-9a-f]{8}\.png$/);
    assert.equal(puts[0]?.type, "image/png");
    assert.equal(logged[0]?.action, "app_asset.added");
    assert.ok(asked.every((p) => p === "app_assets.manage"));

    await send("POST", "?name=Bell&kind=icon", SVG, "image/svg+xml");
    const open = await fetch(`${base()}/public/app-assets`);
    assert.match(open.headers.get("cache-control") ?? "", /public/);
    const list = (await json(open)).data;
    assert.equal(list.count, 2);
    assert.deepEqual(Object.keys(list.images[0]).sort(), ["key", "kind", "name", "size", "type", "updatedAt", "url"]);
    const keys = (assets: AppAsset[]) => assets.map((a) => a.key);
    assert.deepEqual([keys(list.icons), keys(list.images)], [["bell"], ["home_banner"]]);
  });

  it("a replaced file gets a new link; a rename keeps the key", async () => {
    const first = (await json(await send("POST", "?name=Logo&kind=icon", PNG))).data;
    const second = (await json(await send("PUT", "/logo/file", PNG))).data;
    assert.equal(second.key, "logo");
    assert.notEqual(second.url, first.url);
    const renamed = await fetch(`${base()}/admin/app-assets/logo`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Main logo" }),
    });
    assert.deepEqual(
      [(await json(renamed)).data].map((a) => [a.key, a.name]),
      [["logo", "Main logo"]],
    );
    assert.deepEqual(
      logged.map((e) => e.action),
      ["app_asset.added", "app_asset.file_replaced", "app_asset.updated"],
    );
  });

  it("the same name twice, a wrong file and a missing asset are refused; nothing is stored", async () => {
    await send("POST", "?name=Logo&kind=icon", PNG);
    const twice = await send("POST", "?name=LOGO&kind=icon", PNG);
    assert.equal(twice.status, 409);
    assert.equal((await json(twice)).error.code, "APP_ASSET_KEY_TAKEN");
    const wrong = await send("POST", "?name=Notes&kind=image", "just text");
    assert.equal((await json(wrong)).error.code, "ASSET_TYPE_NOT_ALLOWED");
    assert.equal((await json(await send("PUT", "/nope/file", PNG))).error.code, "APP_ASSET_NOT_FOUND");
    const big = await send("POST", "?name=Big&kind=image", Buffer.concat([PNG, Buffer.alloc(1_048_576)]));
    assert.equal((await json(big)).error.code, "ASSET_TOO_LARGE");
    assert.equal(puts.length, 1);
    assert.equal(store.rows.length, 1);
  });

  it("delete takes it off the list and logs the link", async () => {
    await send("POST", "?name=Logo&kind=icon", PNG);
    const res = await fetch(`${base()}/admin/app-assets/logo`, { method: "DELETE" });
    assert.equal(res.status, 204);
    assert.equal((await json(await fetch(`${base()}/public/app-assets`))).data.count, 0);
    assert.equal(logged.at(-1)?.action, "app_asset.deleted");
    assert.match(String(logged.at(-1)?.details?.url), /logo-/);
  });

  it("not set up: a clear 503", async () => {
    const off = new AppAssetsModule({ config, logger, overrides: { store, uploader: null } });
    await assert.rejects(off.port.add({ name: "Logo", kind: "icon", by: "x" }, PNG), code("MEDIA_UPLOAD_DISABLED"));
  });
});
