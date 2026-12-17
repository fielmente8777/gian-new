import assert from "node:assert/strict";
import { DevLogMailer } from "../../../integrations/mail/mailer.js";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import { pino } from "pino";

import { App } from "../../../app.js";
import { MediaUrls } from "../../../integrations/aws/media-urls.js";
import { EventBus } from "../../../shared/events/event-bus.js";
import { AuthModule } from "../../auth/index.js";
import { FakeGoogle, InMemoryCredentials, InMemoryRefreshTokens, InMemoryUsers, testConfig } from "../../auth/__tests__/fakes.js";
import { LegacyTokenService } from "../../auth/services/legacy-token.service.js";
import type { PropertyKey, SiteRef, WebsiteStore } from "../types/website.types.js";
import { WebsiteModule } from "../website.module.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();
const S3 = "https://eazotel-clients-images.s3.ap-south-1.amazonaws.com/web/a.jpg";

class FakeSites implements WebsiteStore {
  async site(key: PropertyKey): Promise<SiteRef | null> {
    if (key.hid !== "11111111") return null;
    return { id: "s1", hotel: { Gallery: [{ Category: "Lobby", Images: [S3], Required: true }] } };
  }
  async addImages() {
    return true;
  }
  async removeImage() {
    return true;
  }
  async setImages() {
    return true;
  }
  async engineBanner() {
    return S3;
  }
  async setEngineBanner() {
    return true;
  }
  async replaceList() {
    return true;
  }
  async setFields() {
    return true;
  }
  async mirrorToEngine() {}
}

describe("GET /api/v1/website/photos and /api/v1/public/property-photos (one photo source)", () => {
  const config = testConfig();
  const logger = pino({ level: "silent" });
  const users = new InMemoryUsers();
  const legacy = new LegacyTokenService(config.auth);
  const auth = new AuthModule({
    config: config.auth,
    logger,
    events: new EventBus(logger),
    users,
    mailer: new DevLogMailer(logger),
    overrides: { credentials: new InMemoryCredentials(), refreshTokens: new InMemoryRefreshTokens(), google: new FakeGoogle() },
  });
  const website = new WebsiteModule({
    auth: auth.authenticate,
    domainOf: async () => "lakegroup",
    mediaUrls: new MediaUrls("eazotel-clients-images", "ap-south-1", "https://media.eazotel.com"),
    roomPhotos: async (_ndid, hid) => (hid === "11111111" ? [{ id: "r1", name: "Pine Cottage", type: "Deluxe", photos: [S3] }] : []),
    overrides: { store: new FakeSites() },
  });
  const server = new App({ config: config.app, logger, modules: [auth, website] }).express.listen(0);
  let base = "";
  users.add({ email: "owner@lake.test", ndid: "lake", isAdmin: true });

  before(async () => {
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => server.close());

  const expected = {
    categories: [{ name: "Lobby", images: ["https://media.eazotel.com/web/a.jpg"], required: true }],
    engineBanner: "https://media.eazotel.com/web/a.jpg",
    rooms: [{ id: "r1", name: "Pine Cottage", type: "Deluxe", photos: ["https://media.eazotel.com/web/a.jpg"] }],
  };

  it("signed in: gallery, room photos and engine banner in one answer, CloudFront links", async () => {
    const res = await fetch(`${base}/api/v1/website/photos?hid=11111111`, { headers: { authorization: `Bearer ${await legacy.sign("owner@lake.test")}` } });
    assert.equal(res.status, 200);
    assert.deepEqual((await json(res)).data, expected);
    assert.equal((await fetch(`${base}/api/v1/website/photos?hid=11111111`)).status, 401);
  });

  it("public, no sign-in: the same photos for the booking link, cacheable", async () => {
    const res = await fetch(`${base}/api/v1/public/property-photos?id=lake&hid=11111111`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "public, max-age=60");
    assert.deepEqual((await json(res)).data, expected);
  });

  it("public: a property without a website or rooms answers empty lists, never an error page", async () => {
    const { data } = await json(await fetch(`${base}/api/v1/public/property-photos?id=lake&hid=99999999`));
    assert.deepEqual(data.categories, []);
    assert.deepEqual(data.rooms, []);
  });
});
