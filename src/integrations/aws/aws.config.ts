import { z } from "zod";

import { ConfigSection, type ConfigValue } from "../../config/config-section.js";

const schema = z.object({
  // Photo uploads (room photos, …) go to this S3 bucket. All four values come from gian's .env
  // (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION, AWS_BUCKET_NAME) or a new IAM user that
  // may only s3:PutObject in this bucket. Any of them empty: uploads answer 503 MEDIA_UPLOAD_DISABLED.
  MEDIA_S3_BUCKET: z.string().optional(),
  MEDIA_S3_REGION: z.string().default("ap-south-1"),
  MEDIA_AWS_ACCESS_KEY_ID: z.string().optional(),
  MEDIA_AWS_SECRET_ACCESS_KEY: z.string().optional(),
  // Public address of that bucket's files: CloudFront, never the raw S3 address (cheaper).
  // https://media.eazotel.com is CloudFront in front of eazotel-clients-images (the bucket gian
  // uses, its CLOUDFRONT_URL). Old links to the bucket's S3 address are turned into this too.
  MEDIA_PUBLIC_URL: z.url().default("https://media.eazotel.com"),
  // largest photo accepted, in megabytes (the dashboard shrinks photos before sending)
  MEDIA_MAX_IMAGE_MB: z.coerce.number().int().min(1).max(25).default(8),
});

export const awsConfig = new ConfigSection("aws", schema);
export type AwsConfig = ConfigValue<typeof awsConfig>;
