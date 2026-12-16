import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

type Format = "gmail" | "secret-box";

/**
 * Seals Google refresh tokens exactly the way gian does, so gian keeps reading what this server
 * saves (and the other way round). Both use AES-256-GCM with a raw 32-byte key written as 64 hex
 * characters; only the text layout differs:
 *
 *   gmail       "<iv>:<tag>:<data>" in hex            (gian's gmailOAuth.service, gmailconnections)
 *   secret-box  "v1.<iv>.<tag>.<data>" in base64url   (gian's utils/secretBox, googledriveintegrations)
 *
 * This is not shared/utils/SecretBox: that one derives its key from a passphrase.
 */
export class GianTokenCipher {
  private constructor(
    private readonly key: Buffer,
    private readonly format: Format,
  ) {}

  /** null when the key is missing or not 64 hex characters */
  static gmail(hexKey: string | undefined): GianTokenCipher | null {
    return GianTokenCipher.create(hexKey, "gmail");
  }

  static secretBox(hexKey: string | undefined): GianTokenCipher | null {
    return GianTokenCipher.create(hexKey, "secret-box");
  }

  static isKey(hexKey: string | undefined): boolean {
    return /^[0-9a-fA-F]{64}$/.test((hexKey ?? "").trim());
  }

  seal(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return this.format === "gmail"
      ? [iv.toString("hex"), tag.toString("hex"), data.toString("hex")].join(":")
      : ["v1", iv.toString("base64url"), tag.toString("base64url"), data.toString("base64url")].join(".");
  }

  /** Throws on a wrong key or a damaged value. */
  open(sealed: string): string {
    const [iv, tag, data] = this.parts(sealed);
    const decipher = createDecipheriv("aes-256-gcm", this.key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  }

  private parts(sealed: string): [Buffer, Buffer, Buffer] {
    if (this.format === "gmail") {
      const [iv, tag, data] = sealed.split(":");
      if (!iv || !tag || !data) throw new Error("Malformed sealed token");
      return [Buffer.from(iv, "hex"), Buffer.from(tag, "hex"), Buffer.from(data, "hex")];
    }
    const [version, iv, tag, data] = sealed.split(".");
    if (version !== "v1" || !iv || !tag || !data) throw new Error("Malformed sealed token");
    return [Buffer.from(iv, "base64url"), Buffer.from(tag, "base64url"), Buffer.from(data, "base64url")];
  }

  private static create(hexKey: string | undefined, format: Format): GianTokenCipher | null {
    if (!GianTokenCipher.isKey(hexKey)) return null;
    return new GianTokenCipher(Buffer.from((hexKey as string).trim(), "hex"), format);
  }
}
