import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { S3Client } from "../s3.client.js";

describe("S3Client signing (AWS Signature Version 4)", () => {
  it("matches the example in AWS's S3 documentation (GET Object)", () => {
    // docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html, "Example: GET Object"
    const authorization = S3Client.authorization(
      {
        method: "GET",
        host: "examplebucket.s3.amazonaws.com",
        path: "/test.txt",
        headers: {
          host: "examplebucket.s3.amazonaws.com",
          range: "bytes=0-9",
          "x-amz-content-sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
          "x-amz-date": "20130524T000000Z",
        },
        payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        region: "us-east-1",
        amzDate: "20130524T000000Z",
      },
      { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" },
    );
    assert.equal(
      authorization,
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, " +
        "SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, " +
        "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
  });

  it("encodes each part of a key and keeps the slashes", () => {
    assert.equal(S3Client.encodePath("rooms/a b/it's.webp"), "/rooms/a%20b/it%27s.webp");
  });

  it("sends a signed PUT and reports S3's refusal", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const ok = new S3Client("bkt", "ap-south-1", { accessKeyId: "AK", secretAccessKey: "SK" }, (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response("", { status: 200 });
    }) as typeof fetch);
    await ok.putObject("rooms/x.webp", Buffer.from("img"), "image/webp");
    assert.equal(seen[0]?.url, "https://bkt.s3.ap-south-1.amazonaws.com/rooms/x.webp");
    const headers = seen[0]?.init.headers as Record<string, string>;
    assert.match(headers.authorization!, /^AWS4-HMAC-SHA256 Credential=AK\/\d{8}\/ap-south-1\/s3\/aws4_request, SignedHeaders=cache-control;content-type;host;x-amz-content-sha256;x-amz-date, Signature=[a-f0-9]{64}$/);

    const refused = new S3Client("bkt", "ap-south-1", { accessKeyId: "AK", secretAccessKey: "SK" }, (async () =>
      new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 })) as unknown as typeof fetch);
    await assert.rejects(refused.putObject("rooms/x.webp", Buffer.from("img"), "image/webp"), /403.*AccessDenied/);
  });
});
