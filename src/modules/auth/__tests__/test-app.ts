import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";

import { pino } from "pino";

import { App } from "../../../app.js";
import { EventBus } from "../../../shared/events/event-bus.js";
import { AuthModule } from "../auth.module.js";
import { LegacyTokenService } from "../services/legacy-token.service.js";
import {
  FakeGoogle,
  FakeMailbox,
  InMemoryCredentials,
  InMemoryLoginChallenges,
  InMemoryRefreshTokens,
  InMemoryUsers,
  testConfig,
} from "./fakes.js";

/**
 * Limits high enough that a test file signing in many times never trips them. Tests about
 * the limits pass their own values.
 */
const RELAXED_LIMITS = {
  // these tests cover the two-step sign-in; auth.direct-login.http.test.ts covers the default
  AUTH_LOGIN_CODE_METHODS: "password,google",
  AUTH_OTP_MAX_PER_HOUR: "1000",
  AUTH_OTP_REQUEST_LIMIT: "1000",
  AUTH_OTP_VERIFY_FAILURE_LIMIT: "1000",
};

/** The real App + AuthModule over HTTP, with in-memory stores instead of MongoDB. */
export async function startApp(env: Record<string, string> = {}, { adminTeam = [] as string[] } = {}) {
  const config = testConfig({ ...RELAXED_LIMITS, ...env });
  const logger = pino({ level: "silent" });
  const users = new InMemoryUsers();
  const refreshTokens = new InMemoryRefreshTokens();
  const challenges = new InMemoryLoginChallenges();
  const mailbox = new FakeMailbox();
  const events = new EventBus(logger);
  const auth = new AuthModule({
    config: config.auth,
    logger,
    events,
    users,
    mailer: mailbox,
    isAdminTeam: async (email) => adminTeam.includes(email),
    overrides: { credentials: new InMemoryCredentials(), refreshTokens, challenges, google: new FakeGoogle() },
  });
  const server = new App({ config: config.app, logger, modules: [auth] }).express.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(base + path, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  const get = (path: string, token: string) => fetch(base + path, { headers: { authorization: `Bearer ${token}` } });
  const del = (path: string, token: string, headers: Record<string, string> = {}) =>
    fetch(base + path, { method: "DELETE", headers: { authorization: `Bearer ${token}`, ...headers } });

  /** Step 2 with the code that was just emailed to `email`. */
  const verify = (challengeId: string, email: string, headers: Record<string, string> = {}) =>
    post("/api/v1/auth/otp/verify", { challengeId, code: mailbox.codeFor(email) }, headers);

  /**
   * Both steps of an email + password login. Returns the step-2 response (session body and
   * refresh cookie), so tests can read either.
   */
  const signIn = async (email: string, password: string, headers: Record<string, string> = {}) => {
    const started = await post("/api/v1/auth/login", { email, password }, headers);
    assert.equal(started.status, 200, `step 1 answered ${started.status}`);
    const { challengeId } = (await readJson(started)).data;
    const res = await verify(challengeId, email, headers);
    assert.equal(res.status, 200, `step 2 answered ${res.status}`);
    return res;
  };

  /** Both steps of a sign-up. Returns the step-2 response (201). */
  const signUp = async (email: string, password: string, name = "New Hotel") => {
    const started = await post("/api/v1/auth/register", { email, password, name });
    assert.equal(started.status, 200, `sign-up step 1 answered ${started.status}`);
    const res = await verify((await readJson(started)).data.challengeId, email);
    assert.equal(res.status, 201, `sign-up step 2 answered ${res.status}`);
    return res;
  };

  return {
    base,
    post,
    get,
    del,
    verify,
    signIn,
    signUp,
    users,
    refreshTokens,
    challenges,
    mailbox,
    events,
    legacy: new LegacyTokenService(config.auth),
    clientAccountTokens: auth.clientAccountTokens,
    close: () => server.close(),
  };
}

// fetch types json() as unknown; these tests inspect arbitrary response bodies
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const readJson = async (res: Response | Promise<Response>): Promise<any> => (await res).json();
export const cookieOf = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith("ez_rt="));
export const cookieValue = (setCookie: string | undefined) => setCookie?.split(";")[0] ?? "";
