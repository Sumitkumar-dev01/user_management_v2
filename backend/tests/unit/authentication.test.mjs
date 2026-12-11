import { beforeAll, expect, jest, test } from "@jest/globals";
import { randomBytes, randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { createAccessTokens } from "../../dist/utils/access-token.js";
import { comparePassword, hashPassword } from "../../dist/utils/password.js";
import { AuthenticationService } from "../../dist/services/authentication.service.js";
import { loginSchema, registerSchema } from "../../dist/validators/auth.validator.js";

const key = randomBytes(32).toString("hex");
const tokens = createAccessTokens(key, "test-issuer", "test-audience");
const now = new Date("2030-01-01T00:00:00.000Z");
const password = "fixture only password";
const email = "fixture@example.invalid";
let passwordHash;
beforeAll(async () => { passwordHash = await hashPassword(password); });

function fixture(overrides = {}) {
  const account = {
    id: 11, name: "Fixture", email, passwordHash, version: 0, role: { id: 22, name: "USER" },
    approvalStatus: "APPROVED", accountStatus: "ACTIVE", emailVerifiedAt: now, deletedAt: null,
    ...overrides,
  };
  let stored;
  const stores = {
    roles: { findByName: jest.fn(async () => account.role) },
    users: {
      findByEmail: jest.fn(async () => null),
      registerRegularUser: jest.fn(async ({ name, email }) =>
        ({ id: 12, name, email, accountStatus: "ACTIVE", approvalStatus: "PENDING" })),
      findLoginCredentials: jest.fn(async () => account),
      recordLogin: jest.fn(async () => ({ count: 1 })),
      findAuthorizationAccount: jest.fn(async () => account),
    },
    sessions: {
      create: jest.fn(async (session) => { stored = { ...session, revokedAt: null }; return { id: session.id }; }),
      find: jest.fn(async () => stored),
      revoke: jest.fn(async (id, userId) => {
        if (stored?.id !== id || stored.userId !== userId || stored.revokedAt) return { count: 0 };
        stored.revokedAt = now;
        return { count: 1 };
      }),
    },
  };
  const deps = { ...stores, transaction: jest.fn((operation) => operation(stores)),
    tokens, sessionLifetimeSeconds: 60 * 60, clock: () => now };
  return { stores, deps, account, service: new AuthenticationService(deps) };
}

test("bcrypt does not truncate, trims nothing, and salts each hash", async () => {
  expect(await comparePassword(password, passwordHash)).toBe(true);
  expect(await comparePassword(password + " ", passwordHash)).toBe(false);
  expect(await hashPassword(password)).not.toBe(passwordHash);
  await expect(hashPassword("😀".repeat(19))).rejects.toThrow();
  expect(await comparePassword("x".repeat(73), passwordHash)).toBe(false);
});

test("registration parser normalizes email and rejects mismatches, extra keys and oversized inputs", () => {
  const input = { name: " Fixture ", email: " FIXTURE@example.invalid ", password, confirmPassword: password };
  expect(registerSchema.parse(input)).toMatchObject({ name: "Fixture", email, password });
  for (const patch of [
    { email: "bad" }, { name: undefined }, { confirmPassword: "wrong" }, { role: "ADMIN" },
    { accountStatus: "ACTIVE" }, { unknown: true }, { password: "😀".repeat(19) },
  ]) expect(registerSchema.safeParse({ ...input, ...patch }).success).toBe(false);
  expect(loginSchema.safeParse({ email, password: "legacy" }).success).toBe(true);
  expect(loginSchema.safeParse({ email, password, userId: 11 }).success).toBe(false);
});

test("registration resolves USER and passes one hash into the atomic repository operation", async () => {
  const { stores, service, deps } = fixture();
  const result = await service.register({ email, name: "Fixture", password, confirmPassword: password });
  expect(result).toMatchObject({ approvalStatus: "PENDING" });
  expect(result).not.toHaveProperty("passwordHash");
  expect(stores.roles.findByName).toHaveBeenCalledWith("USER");
  expect(deps.transaction).toHaveBeenCalledTimes(1);
  expect(await comparePassword(password, stores.users.registerRegularUser.mock.calls[0][0].passwordHash)).toBe(true);
});

test("registration reserves existing emails and handles concurrent unique conflicts", async () => {
  const { stores, service } = fixture();
  const input = { email, password, name: "Fixture", confirmPassword: password };
  stores.users.findByEmail.mockResolvedValueOnce({ id: 1 });
  await expect(service.register(input)).rejects.toMatchObject({ status: 409 });
  stores.users.registerRegularUser.mockRejectedValueOnce({ code: "P2002" });
  await expect(service.register(input)).rejects.toMatchObject({ status: 409 });
});

test("JWT checks signature, expiry, algorithm, issuer, audience and purpose", () => {
  const sid = randomUUID();
  const { token, expiresAt } = tokens.sign(11, sid, new Date(now.getTime() + 30_000), now);
  expect(expiresAt.getTime()).toBe(now.getTime() + 30_000);
  expect(tokens.verify(token, now)).toEqual({ userId: 11, sessionId: sid });
  expect(() => tokens.verify(token, expiresAt)).toThrow();
  expect(() => tokens.verify(token.slice(0, -8) + "tampered", now)).toThrow();
  const iat = Math.floor(now.getTime() / 1000);
  for (const patch of [{ type: "refresh" }, { sid: undefined }, { iss: "wrong" }, { aud: "wrong" }]) {
    const altered = jwt.sign({ sid, type: "access", sub: "11", iat, exp: iat + 60,
      iss: "test-issuer", aud: "test-audience", ...patch }, Buffer.from(key, "hex"));
    expect(() => tokens.verify(altered, now)).toThrow();
  }
  const badAlgorithm = jwt.sign({ sid, type: "access", sub: "11", iat, exp: iat + 60,
    iss: "test-issuer", aud: "test-audience" }, Buffer.from(key, "hex"), { algorithm: "HS384" });
  expect(() => tokens.verify(badAlgorithm, now)).toThrow();
});

test.each(["PENDING", "REJECTED"])("verified %s user gets restricted access", async (approvalStatus) => {
  const { service } = fixture({ approvalStatus });
  const result = await service.login({ email, password });
  expect(result.user.access).toBe("restricted");
  await expect(service.authenticate(result.accessToken.token)).resolves.toMatchObject({ access: "restricted" });
});

test.each([
  { emailVerifiedAt: null }, { accountStatus: "SUSPENDED" }, { accountStatus: "DEACTIVATED" },
  { accountStatus: "DELETED" }, { deletedAt: now }, { approvalStatus: "NOT_REQUIRED" },
])("denied accounts create no session %#", async (overrides) => {
  const { stores, service } = fixture(overrides);
  await expect(service.login({ email, password })).rejects.toMatchObject({ status: 403 });
  expect(stores.sessions.create).not.toHaveBeenCalled();
});

test("missing or invalid credentials share the same denial", async () => {
  const { stores, service } = fixture({ passwordHash: null });
  await expect(service.login({ email, password })).rejects.toMatchObject({ status: 401 });
  stores.users.findLoginCredentials.mockResolvedValueOnce(null);
  await expect(service.login({ email, password })).rejects.toMatchObject({ status: 401 });
  const valid = fixture();
  await expect(valid.service.login({ email, password: "wrong" })).rejects.toMatchObject({ status: 401 });
  expect(valid.stores.sessions.create).not.toHaveBeenCalled();
});

test("signing failure never records a login and a failed conditional write creates no session", async () => {
  const { stores, service, deps } = fixture();
  const broken = new AuthenticationService({ ...deps, tokens: { ...tokens, sign() { throw new Error("signing"); } } });
  await expect(broken.login({ email, password })).rejects.toThrow("signing");
  expect(deps.transaction).not.toHaveBeenCalled();
  stores.users.recordLogin.mockResolvedValueOnce({ count: 0 });
  await expect(service.login({ email, password })).rejects.toMatchObject({ status: 403 });
  expect(stores.sessions.create).not.toHaveBeenCalled();
});

test("authenticated requests observe current roles, expiry, ownership and revocation", async () => {
  const { account, service, stores } = fixture();
  const { accessToken: { token } } = await service.login({ email, password });
  await expect(service.authenticate(token)).resolves.toMatchObject({ role: "USER", access: "full" });
  stores.sessions.find.mockResolvedValueOnce({ userId: 99, expiresAt: new Date(now.getTime() + 1000), revokedAt: null });
  await expect(service.authenticate(token)).rejects.toMatchObject({ status: 401 });
  stores.sessions.find.mockResolvedValueOnce({ userId: 11, expiresAt: now, revokedAt: null });
  await expect(service.authenticate(token)).rejects.toMatchObject({ status: 401 });
  account.role = { id: 33, name: "ADMIN" };
  account.approvalStatus = "NOT_REQUIRED";
  await expect(service.authenticate(token)).resolves.toMatchObject({ role: "ADMIN", roleId: 33 });
  account.accountStatus = "DEACTIVATED";
  await expect(service.authenticate(token)).rejects.toMatchObject({ status: 403 });
  await expect(service.logout(token)).resolves.toBe(true);
  await expect(service.logout(token)).resolves.toBe(false);
  await expect(service.authenticate(token)).rejects.toMatchObject({ status: 401 });
});

test("JWT denies missing, malformed and invalid required claims", () => {
  const sid = randomUUID(), iat = Math.floor(now.getTime() / 1000);
  const valid = { sid, type: "access", sub: "11", iat, exp: iat + 60, iss: "test-issuer", aud: "test-audience" };
  for (const patch of [
    { sub: undefined }, { sub: "0" }, { sub: 11 }, { sub: "999999999999999999" },
    { sid: "invalid" }, { exp: undefined }, { iat: iat + 1 }, { aud: ["test-audience"] },
  ]) {
    const claims = Object.fromEntries(Object.entries({ ...valid, ...patch })
      .filter(([, value]) => value !== undefined));
    const token = jwt.sign(claims, Buffer.from(key, "hex"));
    expect(() => tokens.verify(token, now)).toThrow();
  }
  const token = jwt.sign(valid, Buffer.from(key, "hex"));
  const [header, _payload, signature] = token.split(".");
  const changed = Buffer.from(JSON.stringify({ ...valid, sub: "12" })).toString("base64url");
  expect(() => tokens.verify([header, changed, signature].join("."), now)).toThrow();
});
