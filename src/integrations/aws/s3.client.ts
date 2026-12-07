import { createHash, createHmac } from "node:crypto";

export interface S3Credentials {
  accessKeyId: string;
  secretAccessKey: string;
}

/** What the request needs signed (AWS Signature Version 4). */
export interface SignInput {
  method: string;
  host: string;
  /** already URI-encoded path, e.g. "/rooms/a%20b.webp" */
  path: string;
  headers: Record<string, string>;
  payloadHash: string;
  region: string;
  /** "YYYYMMDDTHHMMSSZ" */
  amzDate: string;
}

/**
 * The few S3 calls gian-new needs, over plain HTTPS with AWS Signature Version 4 made with Node's
 * crypto: no AWS SDK package. Tested against the example signature in AWS's S3 documentation.
 */
export class S3Client {
  constructor(
    private readonly bucket: string,
    private readonly region: string,
    private readonly credentials: S3Credentials,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  get host(): string {
    return `${this.bucket}.s3.${this.region}.amazonaws.com`;
  }

  /** The object's own S3 address. */
  objectUrl(key: string): string {
    return `https://${this.host}${S3Client.encodePath(key)}`;
  }

  /** Uploads one object. Throws with S3's answer when it is refused. */
  async putObject(key: string, body: Buffer, contentType: string, cacheControl = "public, max-age=31536000, immutable"): Promise<void> {
    const amzDate = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const payloadHash = S3Client.sha256(body);
    const headers: Record<string, string> = {
      "cache-control": cacheControl,
      "content-type": contentType,
      host: this.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
    };
    const path = S3Client.encodePath(key);
    const authorization = S3Client.authorization(
      { method: "PUT", host: this.host, path, headers, payloadHash, region: this.region, amzDate },
      this.credentials,
    );
    const { host: _host, ...sent } = headers;
    const res = await this.fetcher(`https://${this.host}${path}`, {
      method: "PUT",
      headers: { ...sent, authorization },
      body: new Uint8Array(body),
    });
    if (!res.ok) {
      const text = (await res.text()).slice(0, 300);
      throw new Error(`S3 refused the upload (${res.status}): ${text.replace(/\s+/g, " ")}`);
    }
  }

  /** The Authorization header for a request (SigV4, service s3). */
  static authorization(input: SignInput, credentials: S3Credentials): string {
    const day = input.amzDate.slice(0, 8);
    const names = Object.keys(input.headers).map((h) => h.toLowerCase()).sort();
    const lower = Object.fromEntries(Object.entries(input.headers).map(([k, v]) => [k.toLowerCase(), v]));
    const canonicalHeaders = names.map((n) => `${n}:${String(lower[n]).trim()}\n`).join("");
    const signedHeaders = names.join(";");
    const canonicalRequest = [input.method, input.path, "", canonicalHeaders, signedHeaders, input.payloadHash].join("\n");
    const scope = `${day}/${input.region}/s3/aws4_request`;
    const stringToSign = ["AWS4-HMAC-SHA256", input.amzDate, scope, S3Client.sha256(canonicalRequest)].join("\n");
    const hmac = (key: Buffer | string, data: string) => createHmac("sha256", key).update(data, "utf8").digest();
    const signingKey = hmac(hmac(hmac(hmac(`AWS4${credentials.secretAccessKey}`, day), input.region), "s3"), "aws4_request");
    const signature = createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");
    return `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  }

  static sha256(data: Buffer | string): string {
    return createHash("sha256").update(data).digest("hex");
  }

  /** "/a b/c.webp" style key → "/a%20b/c.webp" (each part encoded, slashes kept) */
  static encodePath(key: string): string {
    return `/${key
      .split("/")
      .map((part) => encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
      .join("/")}`;
  }
}
