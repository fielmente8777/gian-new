import assert from "node:assert/strict";
import { DevLogMailer } from "../../../integrations/mail/mailer.js";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import { pino } from "pino";

import { App } from "../../../app.js";
import { EventBus } from "../../../shared/events/event-bus.js";
import { AuthModule } from "../../auth/index.js";
import { FakeGoogle, InMemoryCredentials, InMemoryRefreshTokens, InMemoryUsers, testConfig } from "../../auth/__tests__/fakes.js";
import { LegacyTokenService } from "../../auth/services/legacy-token.service.js";
import { MediaModule } from "../media.module.js";
import type { ImageUploader } from "../services/image-upload.service.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x24, 0, 0, 0]), Buffer.from("WEBPVP8 ")]);

class RecordingUploader implements ImageUploader {
  readonly puts: { key: string; size: number; type: string }[] = [];
  async putObject(key: string, body: Buffer, type: string) {
    this.puts.push({ key, size: body.length, type });
  }
  objectUrl(key: string) {
    return `https://bucket.s3.ap-south-1.amazonaws.com/${key}`;
  }
}

describe("POST /api/v1/media/images", () => {
  const config = testConfig();
  const logger = pino({ level: "silent" });
  const users = new InMemoryUsers();
  const uploader = new RecordingUploader();
  const legacy = new LegacyTokenService(config.auth);
  const auth = new AuthModule({
    config: config.auth,
    logger,
    events: new EventBus(logger),
    users,
    mailer: new DevLogMailer(logger),
    overrides: { credentials: new InMemoryCredentials(), refreshTokens: new InMemoryRefreshTokens(), google: new FakeGoogle() },
  });
  const media = (u: ImageUploader | null) =>
    new MediaModule({
      config: { MEDIA_S3_REGION: "ap-south-1", MEDIA_MAX_IMAGE_MB: 1, MEDIA_PUBLIC_URL: "https://media.eazotel.com" },
      logger,
      auth: auth.authenticate,
      overrides: { uploader: u },
    });
  const on = new App({ config: config.app, logger, modules: [auth, media(uploader)] }).express.listen(0);
  const off = new App({ config: config.app, logger, modules: [auth, media(null)] }).express.listen(0);
  const url = (server: typeof on) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = async (server: typeof on, body: Buffer, type: string, hid = "11111111", email = "owner@lake.test") =>
    fetch(`${url(server)}/api/v1/media/images?hid=${hid}`, {
      method: "POST",
      headers: { authorization: `Bearer ${await legacy.sign(email)}`, "content-type": type },
      body: new Uint8Array(body),
    });

  users.add({ email: "owner@lake.test", ndid: "lake", isAdmin: true });
  users.add({ email: "desk@lake.test", ndid: "lake", isAdmin: false, role: "admin", scopes: [], locations: [{ hid: "11111111", scopes: [] }] });

  before(async () => {
    await Promise.all([on, off].map((s) => new Promise((resolve) => (s.listening ? resolve(null) : s.once("listening", resolve)))));
  });
  after(() => {
    on.close();
    off.close();
  });

  it("stores a JPEG under rooms/<ndid>/<hid>/ and answers its media.eazotel.com link", async () => {
    const res = await send(on, JPEG, "image/jpeg");
    assert.equal(res.status, 201);
    const { data } = await json(res);
    assert.match(data.url, /^https:\/\/media\.eazotel\.com\/rooms\/lake\/11111111\/[0-9a-f-]{36}\.jpg$/);
    assert.equal(uploader.puts.at(-1)?.type, "image/jpeg");
  });

  it("the file's own bytes decide its type (a WebP sent as jpeg is stored as WebP)", async () => {
    const { data } = await json(await send(on, WEBP, "image/jpeg"));
    assert.equal(data.type, "image/webp");
    assert.match(data.url, /\.webp$/);
  });

  it("refuses what is not a photo, a file too large, and an empty body", async () => {
    assert.equal((await json(await send(on, Buffer.from("<svg></svg>"), "image/svg+xml"))).error.code, "IMAGE_TYPE_NOT_ALLOWED");
    const big = Buffer.concat([JPEG, Buffer.alloc(1_100_000)]);
    assert.equal((await send(on, big, "image/jpeg")).status, 413);
    assert.equal((await json(await send(on, Buffer.alloc(0), "image/jpeg"))).error.code, "IMAGE_MISSING");
  });

  it("a property the member is not on is refused", async () => {
    const res = await send(on, JPEG, "image/jpeg", "22222222", "desk@lake.test");
    assert.equal(res.status, 403);
  });

  it("answers 503 when S3 is not set up", async () => {
    const res = await send(off, JPEG, "image/jpeg");
    assert.equal(res.status, 503);
    assert.equal((await json(res)).error.code, "MEDIA_UPLOAD_DISABLED");
  });
});
