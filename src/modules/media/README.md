# media module

`POST /api/v1/media/images?hid=&folder=rooms|website|packages|engine`. The photo is the raw request body, with its Content-Type.

- **Accepted:** JPEG, PNG or WebP only, decided from the file's own first bytes (not its name or header), up to `MEDIA_MAX_IMAGE_MB`.
- **Stored** in `MEDIA_S3_BUCKET` as `<folder>/<ndid>/<hid>/<random uuid>.<ext>`, with a one-year cache header. A new name every time, so nothing is ever overwritten.
- **Answer:** `{ url, size, type }`. The url is under `MEDIA_PUBLIC_URL` (https://media.eazotel.com, CloudFront in front of eazotel-clients-images), else the S3 address.
- **Who:** anyone who may open the property. 60 uploads a minute per address.
- **S3 is called directly** over HTTPS with AWS Signature Version 4 made with Node's crypto (`integrations/aws/s3.client.ts`). There is no AWS SDK package. The signer is tested against the example in AWS's documentation.
- **Not set up** (any `MEDIA_S3_BUCKET` / `MEDIA_AWS_*` empty): answers 503 `MEDIA_UPLOAD_DISABLED`.

The dashboard shrinks and converts photos to WebP in the browser before sending, so no image package runs on the server.
