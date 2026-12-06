import { randomBytes } from "node:crypto";

import { Router, type Request, type Response } from "express";
import swaggerUi from "swagger-ui-express";

/** Scalar's API reference page, loaded from the CDN: nothing to install. Major version pinned. */
const SCALAR_CDN = "https://cdn.jsdelivr.net/npm/@scalar/api-reference@1";

/**
 * Serves the generated OpenAPI document:
 * - GET /docs               API reference (Scalar): search, try every endpoint, code samples
 *                           (Authentication → Bearer → paste an accessToken)
 * - GET /docs/swagger       the classic Swagger UI, same spec
 * - GET /docs/openapi.json  the raw spec, for Postman import or client generation
 *                           (e.g. openapi-generator → Kotlin client for the Android app)
 *
 * Links are relative to the page, so it works behind nginx at any host (localhost, gn.eazotel.com).
 */
export class ApiDocs {
  static router(spec: Record<string, unknown>): Router {
    const router = Router();
    router.get("/docs/openapi.json", (_req, res) => {
      res.json(spec);
    });
    router.use(
      "/docs/swagger",
      swaggerUi.serve,
      swaggerUi.setup(spec, {
        customSiteTitle: "Eazotel API (Swagger)",
        swaggerOptions: {
          persistAuthorization: true,
          displayRequestDuration: true,
          docExpansion: "list",
          filter: true,
          tryItOutEnabled: true,
          withCredentials: true,
        },
      }),
    );
    router.get(["/docs", "/docs/"], (req, res) => ApiDocs.reference(req, res));
    return router;
  }

  /** The Scalar page. Its own CSP replaces helmet's, which would block the CDN script and inline config. */
  private static reference(req: Request, res: Response): void {
    // "/docs" and "/docs/" need different relative links; one absolute path from the mount point fixes both.
    const specUrl = `${req.baseUrl}/docs/openapi.json`;
    const nonce = randomBytes(16).toString("base64");
    const config = {
      url: specUrl,
      theme: "default",
      layout: "modern",
      darkMode: false,
      hideClientButton: false,
      persistAuth: true,
      withDefaultFonts: true,
      defaultOpenAllTags: false,
      authentication: { preferredSecurityScheme: "bearerAuth" },
      metaData: { title: "Eazotel API" },
    };

    res.setHeader(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}' https://cdn.jsdelivr.net`,
        "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.scalar.com",
        "font-src 'self' data: https://cdn.jsdelivr.net https://fonts.scalar.com",
        "img-src 'self' data: https:",
        "connect-src 'self' https:",
        "worker-src 'self' blob:",
        "frame-ancestors 'self'",
      ].join("; "),
    );
    res.setHeader("X-Robots-Tag", "noindex");
    res.type("html").send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>Eazotel API</title>
  </head>
  <body>
    <div id="app"></div>
    <script src="${SCALAR_CDN}"></script>
    <script nonce="${nonce}">
      Scalar.createApiReference("#app", ${JSON.stringify(config)});
    </script>
  </body>
</html>`);
  }
}
