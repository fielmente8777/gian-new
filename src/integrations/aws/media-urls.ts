/**
 * Our media links go through CloudFront (https://media.eazotel.com in front of the
 * eazotel-clients-images bucket), never the raw S3 address: CloudFront is cheaper and faster.
 * A link to that bucket's S3 address (older uploads) becomes the same file's CloudFront link.
 * Links to other buckets or other sites are left exactly as they are.
 */
export class MediaUrls {
  private readonly s3Hosts: Set<string>;
  private readonly publicBase: string | null;

  constructor(bucket: string | undefined, region: string, publicUrl: string | undefined) {
    this.publicBase = publicUrl ? publicUrl.replace(/\/+$/, "") : null;
    this.s3Hosts = new Set(
      bucket
        ? [`${bucket}.s3.${region}.amazonaws.com`, `${bucket}.s3.amazonaws.com`, `${bucket}.s3-${region}.amazonaws.com`].map((h) => h.toLowerCase())
        : [],
    );
  }

  /** the CloudFront link for a link to our bucket; any other link unchanged */
  toPublic(link: string): string {
    if (!this.publicBase || this.s3Hosts.size === 0) return link;
    let url: URL;
    try {
      url = new URL(link);
    } catch {
      return link;
    }
    if (!this.s3Hosts.has(url.host.toLowerCase())) return link;
    return `${this.publicBase}${url.pathname}`;
  }
}
