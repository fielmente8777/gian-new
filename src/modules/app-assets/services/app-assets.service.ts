import { randomUUID } from "node:crypto";

import {
  AppAssetFileError,
  AppAssetKeyTakenError,
  AppAssetLimitError,
  AppAssetNotFoundError,
  AppAssetUploadDisabledError,
} from "../errors/app-assets.errors.js";
import type {
  AppAsset,
  AppAssetChanges,
  AppAssetFile,
  AppAssetKind,
  AppAssetsPort,
  AppAssetStore,
  AppAssetUploader,
} from "../types/app-assets.types.js";
import { AssetFile } from "./asset-file.js";

/** the app downloads the whole list, so it stays small */
export const MAX_APP_ASSETS = 1_000;

/** The mobile app's pictures and icons: files in S3, the list in app_assets. */
export class AppAssetsService implements AppAssetsPort {
  constructor(
    private readonly store: AppAssetStore,
    private readonly s3: AppAssetUploader | null,
    private readonly publicUrl: string | null,
    readonly maxBytes: number,
  ) {}

  /** "Home Banner (new).png" → "home_banner_new" */
  static keyFor(name: string): string {
    return name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 60)
      .replace(/_+$/, "");
  }

  list(): Promise<AppAsset[]> {
    return this.store.all(MAX_APP_ASSETS);
  }

  async find(key: string): Promise<AppAsset> {
    const asset = await this.store.findByKey(key);
    if (!asset) throw new AppAssetNotFoundError();
    return asset;
  }

  async add(input: { name: string; kind: AppAssetKind; by: string }, body: Buffer | undefined): Promise<AppAsset> {
    const key = AppAssetsService.keyFor(input.name);
    if (await this.store.findByKey(key)) throw new AppAssetKeyTakenError(key);
    if ((await this.store.count()) >= MAX_APP_ASSETS) throw new AppAssetLimitError(MAX_APP_ASSETS);
    const file = await this.upload(key, body);
    // the unique key decides when two people add the same name at once
    const added = await this.store.insert({ key, name: input.name, kind: input.kind, addedBy: input.by, ...file });
    if (!added) throw new AppAssetKeyTakenError(key);
    return added;
  }

  async replaceFile(key: string, body: Buffer | undefined): Promise<AppAsset> {
    await this.find(key);
    return this.saved(await this.store.update(key, await this.upload(key, body)));
  }

  async update(key: string, changes: AppAssetChanges): Promise<AppAsset> {
    return this.saved(await this.store.update(key, changes));
  }

  /** Off the list only. The file stays in S3: phones that still hold the old list keep working. */
  async remove(key: string): Promise<AppAsset> {
    return this.saved(await this.store.remove(key));
  }

  private saved(asset: AppAsset | null): AppAsset {
    if (!asset) throw new AppAssetNotFoundError();
    return asset;
  }

  private async upload(key: string, body: Buffer | undefined): Promise<AppAssetFile> {
    if (!this.s3) throw new AppAssetUploadDisabledError();
    if (!body?.length) throw new AppAssetFileError("ASSET_MISSING", "Send the file as the request body");
    if (body.length > this.maxBytes) {
      throw new AppAssetFileError(
        "ASSET_TOO_LARGE",
        `The file is larger than ${Math.round(this.maxBytes / 1_048_576)} MB`,
      );
    }
    const { type, ext } = AssetFile.kindOf(body);
    // a new name every time: files are cached for a year, so a replaced one needs a new link
    const path = `app-assets/${key}-${randomUUID().slice(0, 8)}.${ext}`;
    await this.s3.putObject(path, body, type);
    const url = this.publicUrl ? `${this.publicUrl.replace(/\/+$/, "")}/${path}` : this.s3.objectUrl(path);
    return { url, type, size: body.length };
  }
}
