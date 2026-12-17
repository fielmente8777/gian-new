import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MediaUrls } from "../media-urls.js";

describe("MediaUrls (CloudFront, never the raw S3 address)", () => {
  const urls = new MediaUrls("eazotel-clients-images", "ap-south-1", "https://media.eazotel.com/");

  it("turns our bucket's S3 links into CloudFront links, same file", () => {
    assert.equal(
      urls.toPublic("https://eazotel-clients-images.s3.ap-south-1.amazonaws.com/rooms/a%20b/x.webp"),
      "https://media.eazotel.com/rooms/a%20b/x.webp",
    );
    assert.equal(urls.toPublic("https://eazotel-clients-images.s3.amazonaws.com/x.jpg"), "https://media.eazotel.com/x.jpg");
  });

  it("leaves other buckets, other sites and CloudFront links alone", () => {
    for (const link of [
      "https://eazotel-client-images.s3.ap-south-1.amazonaws.com/x.jpg",
      "https://cf.bstatic.com/x.jpg",
      "https://media.eazotel.com/x.jpg",
      "not a link",
    ]) {
      assert.equal(urls.toPublic(link), link);
    }
  });
});
