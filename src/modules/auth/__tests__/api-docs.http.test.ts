import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { readJson, startApp } from "./test-app.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Spec = any;

describe("API docs (/docs, generated from the routes)", () => {
  let app: Awaited<ReturnType<typeof startApp>>;
  let spec: Spec;

  before(async () => {
    app = await startApp();
    spec = await readJson(fetch(`${app.base}/docs/openapi.json`));
  });
  after(() => app.close());

  it("lists every auth route, new and legacy, with full paths", () => {
    assert.equal(spec.openapi, "3.1.0");
    const routes = Object.entries(spec.paths).flatMap(([path, ops]) =>
      Object.keys(ops as object).map((m) => `${m.toUpperCase()} ${path}`),
    );
    for (const route of [
      "POST /api/v1/auth/login",
      "POST /api/v1/auth/register",
      "POST /api/v1/auth/google",
      "POST /api/v1/auth/refresh",
      "POST /api/v1/auth/logout",
      "GET /api/v1/auth/me",
      "POST /api/v1/auth/password",
      "POST /api/v1/auth/legacy/exchange",
      "POST /api/v1/auth/otp/request",
      "POST /api/v1/auth/otp/verify",
      "POST /api/v1/auth/otp/resend",
      "POST /api/v1/auth/password/forgot",
      "POST /api/v1/auth/password/forgot/resend",
      "POST /api/v1/auth/password/reset",
      "POST /api/v1/auth/logout-all",
      "GET /api/v1/auth/sessions",
      "DELETE /api/v1/auth/sessions/{sessionId}",
      "GET /.well-known/jwks.json",
      "POST /eazotel/ceateuser",
      "POST /user/googleauth",
      "POST /eazotel/edit/password",
      "POST /admin/switch-account",
    ]) {
      assert.ok(routes.includes(route), `${route} missing from docs`);
    }
  });

  it("request schema comes from the DTO that validates the route", () => {
    const login = spec.paths["/api/v1/auth/login"].post;
    const body = login.requestBody.content["application/json"].schema;
    assert.deepEqual(body.required.sort(), ["email", "password"]);
    assert.equal(body.properties.email.format, "email");
    const verify = spec.paths["/api/v1/auth/otp/verify"].post;
    assert.ok(
      verify.parameters.some((p: Spec) => p.name === "X-Client-Platform" && p.in === "header"),
      "the session starts at step 2, so the platform header belongs there",
    );
    assert.deepEqual(login.security, [], "login is public");
    assert.ok(login.responses["429"], "rate limit documented from the middleware");
    assert.ok(login.responses["400"], "validation error documented because the route has a body DTO");
  });

  it("auth comes from the middleware: protected routes need the bearer token", () => {
    assert.deepEqual(spec.paths["/api/v1/auth/me"].get.security, [{ bearerAuth: [] }]);
    assert.ok(spec.paths["/api/v1/auth/me"].get.responses["401"]);
    assert.deepEqual(spec.paths["/api/v1/auth/refresh"].post.security, [{ refreshCookie: [] }]);
  });

  it("responses: envelope for /api/v1, raw bodies for legacy and JWKS", () => {
    const ok = spec.paths["/api/v1/auth/me"].get.responses["200"].content["application/json"].schema;
    assert.deepEqual(ok.required, ["success", "data"]);
    assert.ok(ok.properties.data.properties.isStaff);
    assert.equal(
      spec.paths["/api/v1/auth/me"].get.responses["401"].content["application/json"].schema.$ref,
      "#/components/schemas/Error",
    );

    const legacy = spec.paths["/eazotel/ceateuser"].post;
    assert.equal(legacy.deprecated, true);
    assert.ok(legacy.responses["200"].content["application/json"].schema.properties.Status);
    assert.deepEqual(
      spec.paths["/.well-known/jwks.json"].get.responses["200"].content["application/json"].schema.required,
      ["keys"],
    );
  });

  it("legacy routes are documented but keep nexon's own validation", async () => {
    const res = await app.post("/eazotel/ceateuser", {});
    assert.deepEqual(await readJson(res), { Status: false });
  });

  it("every $ref resolves inside the document (no zod-local #/$defs refs)", () => {
    const text = JSON.stringify(spec);
    assert.ok(!text.includes("#/$defs/"), "a #/$defs/ ref would break Swagger and Scalar");
    for (const [, name] of text.matchAll(/"#\/components\/schemas\/([^"]+)"/g)) {
      assert.ok(spec.components.schemas[name!], `components.schemas.${name} missing`);
    }
    assert.equal(spec.components.schemas.Error.properties.success.const, false);
  });

  it("serves the API reference at /docs with a CSP that lets its script load", async () => {
    for (const path of ["/docs", "/docs/"]) {
      const page = await fetch(`${app.base}${path}`);
      assert.equal(page.status, 200, path);
      assert.match(page.headers.get("content-security-policy") ?? "", /cdn\.jsdelivr\.net/);
      const html = await page.text();
      assert.ok(html.includes("Eazotel API"));
      assert.ok(html.includes('"url":"/docs/openapi.json"'), path);
    }
  });

  it("serves Swagger UI and its assets at /docs/swagger", async () => {
    const page = await fetch(`${app.base}/docs/swagger/`);
    assert.equal(page.status, 200);
    assert.ok((await page.text()).includes("Eazotel API"));
    for (const asset of ["swagger-ui-bundle.js", "swagger-ui-init.js", "swagger-ui.css"]) {
      assert.equal((await fetch(`${app.base}/docs/swagger/${asset}`)).status, 200, asset);
    }
  });
});
