import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * gian's utils/crypto.ts, byte for byte: AES-256-CBC with the 32-character ENCRYPTION_SECRET as
 * the key, a random 16-byte iv, stored as "<iv base64>:<cipher base64>". Keys saved here must open
 * in gian (it places the calls), so this can't use SecretBox.
 */
export class ExotelKeyCipher {
  private readonly key: Buffer;

  constructor(secret: string) {
    this.key = Buffer.from(secret, "utf8");
    if (this.key.length !== 32) throw new Error("Exotel key cipher needs gian's 32-character ENCRYPTION_SECRET");
  }

  encrypt(plain: string): string {
    const iv = randomBytes(16);
    const cipher = createCipheriv("aes-256-cbc", this.key, iv);
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return `${iv.toString("base64")}:${data.toString("base64")}`;
  }

  decrypt(stored: string): string {
    const [iv, data] = stored.split(":");
    if (!iv || data === undefined) throw new Error("Not an encrypted Exotel key");
    const decipher = createDecipheriv("aes-256-cbc", this.key, Buffer.from(iv, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  }
}
