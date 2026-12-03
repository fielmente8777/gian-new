import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const VERSION = "v1";

/**
 * Encrypts small secrets (refresh tokens) before they are stored, with AES-256-GCM.
 * The key is derived from a passphrase in the env (sha256), so any long random string works.
 *
 *   const box = new SecretBox(process.env.X_SECRET);
 *   const stored = box.seal("1//0g...");     // "v1.<iv>.<tag>.<data>", base64url parts
 *   box.open(stored);                         // "1//0g..."
 *
 * GCM also authenticates: a changed or truncated value fails to open instead of
 * decrypting to garbage. `open` throws on a wrong key or a damaged value.
 */
export class SecretBox {
  private readonly key: Buffer;

  constructor(passphrase: string) {
    if (passphrase.length < 32) throw new Error("SecretBox needs a passphrase of at least 32 characters");
    this.key = createHash("sha256").update(passphrase, "utf8").digest();
  }

  seal(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [VERSION, iv.toString("base64url"), tag.toString("base64url"), data.toString("base64url")].join(".");
  }

  open(sealed: string): string {
    const [version, iv, tag, data] = sealed.split(".");
    if (version !== VERSION || !iv || !tag || data === undefined) throw new Error("Not a sealed value");
    const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  }

  static isSealed(value: string): boolean {
    return value.startsWith(`${VERSION}.`) && value.split(".").length === 4;
  }
}
