export const APP_ASSET_KINDS = ["icon", "image"] as const;
export type AppAssetKind = (typeof APP_ASSET_KINDS)[number];

/** One picture the mobile app loads by its key. */
export interface AppAsset {
  /** what the app's code asks for, e.g. "home_banner". Made from the first name; never changes */
  key: string;
  name: string;
  kind: AppAssetKind;
  /** public https link; a replaced file gets a new link, so phones never show the old one from cache */
  url: string;
  /** "image/png", "image/svg+xml" ... */
  type: string;
  /** bytes */
  size: number;
  addedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type NewAppAsset = Omit<AppAsset, "createdAt" | "updatedAt">;
export type AppAssetFile = Pick<AppAsset, "url" | "type" | "size">;
export type AppAssetChanges = Partial<Pick<AppAsset, "name" | "kind">>;

/** app_assets, faked in tests. */
export interface AppAssetStore {
  /** newest first; at most `limit` */
  all(limit: number): Promise<AppAsset[]>;
  count(): Promise<number>;
  findByKey(key: string): Promise<AppAsset | null>;
  /** null when the key is taken */
  insert(asset: NewAppAsset): Promise<AppAsset | null>;
  update(key: string, changes: AppAssetChanges | AppAssetFile): Promise<AppAsset | null>;
  remove(key: string): Promise<AppAsset | null>;
}

/** Where the files go (S3), faked in tests. */
export interface AppAssetUploader {
  putObject(key: string, body: Buffer, contentType: string): Promise<void>;
  objectUrl(key: string): string;
}

/** What the admin console does with the app's assets. */
export interface AppAssetsPort {
  /** largest file accepted, in bytes */
  readonly maxBytes: number;
  list(): Promise<AppAsset[]>;
  find(key: string): Promise<AppAsset>;
  add(input: { name: string; kind: AppAssetKind; by: string }, body: Buffer | undefined): Promise<AppAsset>;
  replaceFile(key: string, body: Buffer | undefined): Promise<AppAsset>;
  update(key: string, changes: AppAssetChanges): Promise<AppAsset>;
  remove(key: string): Promise<AppAsset>;
}
