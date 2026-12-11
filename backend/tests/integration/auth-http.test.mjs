import { expect, jest, test } from "@jest/globals";
import request from "supertest";
import express from "express";
import cookieParser from "cookie-parser";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";

process.env.DATABASE_URL = "mysql://fixture@127.0.0.1:1/fixture";
process.env.FRONTEND_ORIGIN = "http://localhost:5173";
process.env.BCRYPT_COST = "10";
process.env.AUTH_LOGIN_IP_LIMIT = "8";
const { createApp } = await import("../../dist/app.js");
const { composeAuthentication } = await import("../../dist/config/authentication.js");
const { env } = await import("../../dist/config/env.js");
const { logger } = await import("../../dist/config/logger.js");
logger.silent = true;
const { accessCookieScope } = await import("../../dist/config/auth-cookie.js");
const { createAuthenticationRateLimiter } = await import("../../dist/config/auth-rate-limit.js");
const { authenticateSession } = await import("../../dist/middlewares/authentication.js");
const { errorHandler, requestContext } = await import("../../dist/middlewares/index.js");
const { createCsrfCredentials } = await import("../../dist/utils/csrf.js");
const { createAccessTokens } = await import("../../dist/utils/access-token.js");
const { hashPassword } = await import("../../dist/utils/password.js");
const { AuthenticationService } = await import("../../dist/services/authentication.service.js");
const origin = "http://localhost:5173";
const password = "synthetic test password";
const email = "auth-fixture@example.invalid";
const input = { name: "Fixture", email, password, confirmPassword: password };
const registration = "/api/v1/auth/register";
const login = "/api/v1/auth/login";
const logout = "/api/v1/auth/logout";
const passwordHash = await hashPassword(password, 10);

function fixture(overrides = {}) {
  const account = {
    id: 7, version: 0, name: input.name, email, passwordHash, role: { id: 9, name: "USER" },
    approvalStatus: "APPROVED", accountStatus: "ACTIVE", emailVerifiedAt: new Date(), deletedAt: null, ...overrides,
  };
  const sessions = new Map();
  const stores = {
    roles: { findByName: jest.fn(async () => ({ id: 9, name: "USER" })) },
    users: {
      findByEmail: jest.fn(async () => null),
      registerRegularUser: jest.fn(async (row) => ({ id: 7, ...row })),
      findLoginCredentials: jest.fn(async (address) => address === email ? account : null),
      recordLogin: jest.fn(async () => ({ count: 1 })),
      findAuthorizationAccount: jest.fn(async () => account),
    },
    sessions: {
      create: jest.fn(async (row) => { sessions.set(row.id, { ...row, revokedAt: null }); return { id: row.id }; }),
      find: jest.fn(async (id) => sessions.get(id)),
      revoke: jest.fn(async (id, userId, now) => {
        const row = sessions.get(id);
        if (!row || row.userId !== userId || row.revokedAt || row.expiresAt <= now) return { count: 0 };
        row.revokedAt = now;
        return { count: 1 };
      }),
    },
  };
  const transaction = jest.fn((run) => run(stores));
  const client = request(createApp(async () => true, composeAuthentication({ ...stores, transaction })));
  return { account, stores, transaction, client, post: (path) => client.post(path).set("Origin", origin) };
}

async function signIn(f) {
  const response = await f.post(login).send({ email, password }).expect(200);
  return {
    response, cookie: response.headers["set-cookie"][0].split(";")[0], csrf: response.body.data.csrfCredential,
  };
}

test("registration returns a safe 201 and persists server-owned lifecycle fields", async () => {
  const f = fixture();
  const r = await f.post(registration).send({ ...input, email: " AUTH-FIXTURE@example.invalid " }).expect(201);
  expect(r.headers["set-cookie"]).toBeUndefined();
  expect(r.headers["cache-control"]).toBe("no-store");
  expect(r.body.data).toEqual({ id: 7, name: "Fixture", email, accountStatus: "ACTIVE", approvalStatus: "PENDING" });
  expect(f.stores.users.registerRegularUser).toHaveBeenCalledWith({
    roleId: 9, name: "Fixture", email, passwordHash: expect.any(String),
    accountStatus: "ACTIVE", approvalStatus: "PENDING", emailVerifiedAt: null,
    approvals: { create: { attemptNumber: 1, status: "PENDING", submittedData: { name: "Fixture", email } } },
  });
});

const unicode = String.fromCodePoint(0x1f600);
test.each([
  { email: "invalid" }, { email: undefined }, { name: undefined }, { password: undefined },
  { confirmPassword: undefined }, { password: "weak" }, { confirmPassword: "mismatch" },
  { roleId: 1 }, { approvalStatus: "APPROVED" }, { emailVerifiedAt: "today" }, { accountStatus: "ACTIVE" },
  { password: unicode.repeat(19), confirmPassword: unicode.repeat(19) },
])("registration rejects invalid or extra input %#", async (patch) => {
  const f = fixture();
  await f.post(registration).send({ ...input, ...patch }).expect(400);
  expect(f.transaction).not.toHaveBeenCalled();
});

test("Unicode exactly 72 bytes is accepted", async () => {
  const f = fixture(), value = unicode.repeat(18);
  await f.post(registration).send({ ...input, password: value, confirmPassword: value }).expect(201);
});

test.each([undefined, "null", "https://elsewhere.invalid", "http://localhost:5173/path", "http://localhost:5173, https://elsewhere.invalid"])(
  "Origin policy rejects invalid origins %#", async (value) => {
    const f = fixture();
    for (const path of [registration, login, logout]) {
      const r = f.client.post(path);
      if (value !== undefined) r.set("Origin", value);
      await r.send(input).expect(403);
    }
    expect(f.transaction).not.toHaveBeenCalled();
  },
);

test("trusted preflight needs no session or CSRF", async () => {
  const f = fixture();
  const r = await f.client.options(logout).set("Origin", origin)
    .set("Access-Control-Request-Method", "POST").set("Access-Control-Request-Headers", "x-csrf-token").expect(204);
  expect(r.headers["access-control-allow-origin"]).toBe(origin);
  expect(r.headers["access-control-allow-credentials"]).toBe("true");
  expect(r.headers["access-control-allow-headers"]).toMatch(/x-csrf-token/i);
});

test("default production composition mounts the guarded routes without a test router", async () => {
  const client = request(createApp(async () => true));
  await client.post(registration).send(input).expect(403);
  await client.post(login).send({ email, password }).expect(403);
  await client.post(logout).set("Origin", origin).expect(401);
});

test.each(["APPROVED", "PENDING", "REJECTED"])("verified %s user can log in and out", async (approvalStatus) => {
  const f = fixture({ approvalStatus });
  const { response, cookie, csrf } = await signIn(f);
  expect(response.body.data.user.access).toBe(approvalStatus === "APPROVED" ? "full" : "restricted");
  expect(response.body.data).not.toHaveProperty("accessToken");
  expect(response.text).not.toContain(cookie.split("=")[1]);
  expect(response.headers["set-cookie"][0]).toMatch(/Max-Age=89[89]; Path=\/api\/v1;.*HttpOnly; SameSite=Lax/);
  expect(response.headers["set-cookie"][0]).not.toMatch(/; (Secure|Domain)/);
  expect(response.headers["cache-control"]).toBe("no-store");
  const result = await f.post(logout).set("Cookie", cookie).set("X-CSRF-Token", csrf).expect(200);
  expect(result.headers["set-cookie"][0]).toMatch(/^accessToken=; Path=\/api\/v1;.*HttpOnly; SameSite=Lax/);
  await f.post(logout).set("Cookie", cookie).set("X-CSRF-Token", csrf).expect(401);
  expect(f.stores.sessions.revoke).toHaveBeenCalledTimes(1);
});

test.each([undefined, new Date(0), new Date("2099-01-01")])("suspension remains denied %#", async (suspendedUntil) => {
  const f = fixture({ suspendedUntil, accountStatus: "SUSPENDED" });
  await f.post(login).send({ email, password }).expect(403);
  expect(f.stores.sessions.create).not.toHaveBeenCalled();
});

test.each(["ADMIN", "SUPER_ADMIN"])("eligible %s signs in", async (role) => {
  const f = fixture({ role: { id: 12, name: role }, approvalStatus: "NOT_REQUIRED" });
  expect((await signIn(f)).response.body.data.user).toMatchObject({ role, access: "full" });
});

test("logout rejects missing and cross-session CSRF without affecting unrelated sessions", async () => {
  const f = fixture();
  const first = await signIn(f), second = await signIn(f);
  await f.post(logout).set("Cookie", first.cookie).expect(403);
  await f.post(logout).set("Cookie", first.cookie).set("X-CSRF-Token", "invalid").expect(403);
  await f.post(logout).set("Cookie", first.cookie).set("X-CSRF-Token", second.csrf).expect(403);
  expect(f.stores.sessions.revoke).not.toHaveBeenCalled();
  await f.post(logout).set("Cookie", first.cookie).set("X-CSRF-Token", first.csrf).expect(200);
  await f.post(logout).set("Cookie", second.cookie).set("X-CSRF-Token", second.csrf).expect(200);
});

test("spoofed identity, malformed credentials and post-login suspension cannot revoke", async () => {
  const f = fixture();
  await f.post(logout).set("X-User-ID", "7").set("X-Role", "SUPER_ADMIN").expect(401);
  await f.post(logout).set("Cookie", "accessToken=invalid").expect(401);
  const { cookie, csrf } = await signIn(f);
  f.account.accountStatus = "SUSPENDED";
  await f.post(logout).set("Cookie", cookie).set("X-CSRF-Token", csrf).expect(403);
  expect(f.stores.sessions.revoke).not.toHaveBeenCalled();
});

test("logout persistence failure stays private and does not clear the cookie", async () => {
  const f = fixture(), { cookie, csrf } = await signIn(f);
  f.stores.sessions.revoke.mockRejectedValueOnce(new Error("synthetic-private-marker"));
  const result = await f.post(logout).set("Cookie", cookie).set("X-CSRF-Token", csrf).expect(500);
  expect(result.headers["set-cookie"]).toBeUndefined();
  expect(result.text).not.toContain("synthetic-private-marker");
  expect(result.body.requestId).toBe(result.headers["x-request-id"]);
});

test("normalized account failures reserve the five-attempt limit", async () => {
  const f = fixture();
  for (let i = 0; i < 5; i++) await f.post(login).send({ email, password: "wrong" }).expect(401);
  const r = await f.post(login).send({ email: " AUTH-FIXTURE@example.invalid ", password }).expect(429);
  expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
  expect(f.stores.users.findLoginCredentials).toHaveBeenCalledTimes(5);
});

test("registration and login are bounded by socket IP", async () => {
  const f = fixture();
  for (let i = 0; i < 5; i++) await f.post(registration).set("X-Forwarded-For", "192.0.2." + i).send({}).expect(400);
  await f.post(registration).send(input).expect(429);
  for (let i = 0; i < 7; i++) await f.post(login).send({ email: "other-" + i + "@example.invalid", password }).expect(401);
  await signIn(f);
  await f.post(login).send({ email: "new@example.invalid", password }).expect(429);
});

test("limiter bounds in-flight attempts and capacity and expires exhausted buckets", () => {
  let clock = 100;
  const limiter = createAuthenticationRateLimiter(1, 1000, () => clock);
  const permit = limiter.reserve("one", 1, 2000);
  expect(limiter.reserve("one", 1, 2000)).toEqual({ retryAfter: 2 });
  expect(limiter.reserve("two", 1, 2000)).toEqual({ retryAfter: 1 });
  permit.finish(true);
  clock += 2000;
  expect(limiter.reserve("two", 1, 2000)).toHaveProperty("finish");
});

test("CSRF signature, expiry and binding are checked", () => {
  const csrf = createCsrfCredentials(process.env.CSRF_SIGNING_SECRET, 30);
  const session = randomUUID(), now = new Date(2_000_000);
  const expires = new Date(2_010_000);
  const token = csrf.sign(session, expires, now);
  expect(csrf.verify(token, session, now)).toBe(true);
  expect(csrf.verify(token, randomUUID(), now)).toBe(false);
  expect(csrf.verify(token, session, expires)).toBe(false);
  expect(csrf.verify(token + "a", session, now)).toBe(false);
  expect(csrf.verify(token.replace(/^v1/, "v2"), session, now)).toBe(false);
  expect(csrf.verify(token.slice(0, -2) + (token.endsWith("AA") ? "BB" : "AA"), session, now)).toBe(false);
  expect(csrf.verify("x".repeat(101), session, now)).toBe(false);
});

test("restricted principals cannot reach a default protected controller", async () => {
  const app = express(), handler = jest.fn((_req, res) => res.sendStatus(204));
  const service = { authenticate: async () => ({ access: "restricted", sessionId: randomUUID(), userId: 7 }) };
  app.use(requestContext, cookieParser());
  app.get("/protected", authenticateSession(service), handler);
  app.get("/unknown", authenticateSession(service, "unknown"), handler);
  app.use(errorHandler);
  await request(app).get("/protected").set("Cookie", "accessToken=fixture.header.signature").expect(403);
  await request(app).get("/protected").expect(401);
  await request(app).get("/unknown").set("Cookie", "accessToken=fixture.header.signature").expect(403);
  expect(handler).not.toHaveBeenCalled();
});

test("CSRF issuance and session insertion failures deliver no credentials", async () => {
  const f = fixture();
  const service = new AuthenticationService({
    ...f.stores, transaction: f.transaction, sessionLifetimeSeconds: 900,
    tokens: { sign: () => ({ token: "fixture", expiresAt: new Date(Date.now() + 900000) }) },
    issueCsrf() { throw new Error("synthetic CSRF failure"); },
  });
  await expect(service.login({ email, password })).rejects.toThrow("synthetic CSRF failure");
  expect(f.transaction).not.toHaveBeenCalled();
  f.stores.sessions.create.mockRejectedValueOnce(new Error("synthetic session insertion failure"));
  const r = await f.post(login).send({ email, password }).expect(500);
  expect(r.headers["set-cookie"]).toBeUndefined();
  expect(r.body.data).toBeUndefined();
});

test("production cookie policy and startup secret rejection", () => {
  expect(accessCookieScope(true)).toEqual({ httpOnly: true, secure: true, sameSite: "lax", path: "/api/v1" });
  for (const secret of ["", "short", process.env.CSRF_SIGNING_SECRET]) {
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", "await import('./dist/config/env.js')"], {
      env: { ...process.env, JWT_ACCESS_SECRET: secret }, encoding: "utf8",
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Invalid environment configuration");
    expect(r.stderr).not.toContain(process.env.CSRF_SIGNING_SECRET);
  }
});

test.each([
  { emailVerifiedAt: null }, { accountStatus: "DEACTIVATED" }, { deletedAt: new Date() },
  { accountStatus: "INVITED" }, { role: { id: 9, name: "UNKNOWN" } }, { approvalStatus: "NOT_REQUIRED" },
])("ineligible credentials do not establish a session %#", async (fields) => {
  const f = fixture(fields);
  const r = await f.post(login).send({ email, password }).expect(403);
  expect(r.headers["set-cookie"]).toBeUndefined();
  expect(f.stores.sessions.create).not.toHaveBeenCalled();
});

test("mounted login emits a Secure cookie when composed for production", async () => {
  const setting = jest.replaceProperty(env, "NODE_ENV", "production");
  try {
    const { response } = await signIn(fixture());
    expect(response.headers["set-cookie"][0]).toMatch(/; Secure;/);
  } finally {
    setting.restore();
  }
});

test("concurrent account attempts cannot exceed the reservation limit", async () => {
  const f = fixture();
  const results = await Promise.all(Array.from({ length: 7 }, () =>
    f.post(login).send({ email, password: "wrong" })));
  expect(results.map(({ status }) => status).sort()).toEqual([401, 401, 401, 401, 401, 429, 429]);
  expect(f.stores.users.findLoginCredentials).toHaveBeenCalledTimes(5);
});

test("registration conflict and login lookup failure use safe errors", async () => {
  const f = fixture();
  f.stores.users.findByEmail.mockResolvedValueOnce({ id: 23, deletedAt: new Date() });
  await f.post(registration).send(input).expect(409);
  f.stores.users.findLoginCredentials.mockRejectedValueOnce(new Error("private login lookup marker"));
  const r = await f.post(login).send({ email, password }).expect(500);
  expect(r.text).not.toContain("private login lookup marker");
  expect(r.headers["set-cookie"]).toBeUndefined();
});

test("a session missing or deleted after login no longer authenticates", async () => {
  const f = fixture(), { cookie, csrf } = await signIn(f);
  f.stores.sessions.find.mockResolvedValueOnce(null);
  await f.post(logout).set("Cookie", cookie).set("X-CSRF-Token", csrf).expect(401);
  f.account.deletedAt = new Date();
  await f.post(logout).set("Cookie", cookie).set("X-CSRF-Token", csrf).expect(403);
  expect(f.stores.sessions.revoke).not.toHaveBeenCalled();
});

test("expired access cookie cannot revoke or clear a session through logout", async () => {
  const f = fixture();
  const old = new Date(Date.now() - 120000);
  const token = createAccessTokens(env.JWT_ACCESS_SECRET, env.JWT_ISSUER, env.JWT_AUDIENCE)
    .sign(7, randomUUID(), new Date(old.getTime() + 30000), old).token;
  const response = await f.post(logout).set("Cookie", "accessToken=" + token).expect(401);
  expect(response.headers["set-cookie"]).toBeUndefined();
  expect(f.stores.sessions.revoke).not.toHaveBeenCalled();
});
