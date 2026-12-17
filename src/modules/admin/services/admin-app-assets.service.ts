import type { AppAsset, AppAssetChanges, AppAssetKind, AppAssetsPort } from "../../app-assets/index.js";
import type { AdminAuditAction, AdminRecord } from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";

type Changes = Record<string, { from: unknown; to: unknown }>;

/** The mobile app's pictures and icons in the admin console. Every change is logged. */
export class AdminAppAssetsService {
  constructor(
    private readonly assets: AppAssetsPort,
    private readonly audit: Pick<AdminAuditService, "record">,
  ) {}

  async page(): Promise<{ assets: AppAsset[]; maxBytes: number }> {
    return { assets: await this.assets.list(), maxBytes: this.assets.maxBytes };
  }

  async add(
    admin: AdminRecord,
    name: string,
    kind: AppAssetKind,
    body: Buffer | undefined,
    ip?: string,
  ): Promise<AppAsset> {
    const added = await this.assets.add({ name, kind, by: admin.email }, body);
    await this.log(admin, "app_asset.added", added, ip);
    return added;
  }

  async replaceFile(admin: AdminRecord, key: string, body: Buffer | undefined, ip?: string): Promise<AppAsset> {
    const before = await this.assets.find(key);
    const after = await this.assets.replaceFile(key, body);
    await this.log(admin, "app_asset.file_replaced", after, ip, { url: { from: before.url, to: after.url } });
    return after;
  }

  async update(admin: AdminRecord, key: string, changes: AppAssetChanges, ip?: string): Promise<AppAsset> {
    const before = await this.assets.find(key);
    const after = await this.assets.update(key, changes);
    const diff: Changes = Object.fromEntries(
      (["name", "kind"] as const)
        .filter((f) => before[f] !== after[f])
        .map((f) => [f, { from: before[f], to: after[f] }]),
    );
    if (Object.keys(diff).length) await this.log(admin, "app_asset.updated", after, ip, diff);
    return after;
  }

  async remove(admin: AdminRecord, key: string, ip?: string): Promise<void> {
    const removed = await this.assets.remove(key);
    await this.log(admin, "app_asset.deleted", removed, ip);
  }

  private async log(admin: AdminRecord, action: AdminAuditAction, asset: AppAsset, ip?: string, changes?: Changes) {
    await this.audit.record({
      action,
      actorId: admin.id,
      actorEmail: admin.email,
      targetId: asset.key,
      ...(changes ? { changes } : {}),
      // the link stays findable after a delete
      details: { name: asset.name, url: asset.url },
      ip: ip ?? null,
    });
  }
}
