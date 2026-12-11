import { afterAll, beforeAll, describe, expect, test } from "@jest/globals";
import { randomBytes, randomUUID } from "node:crypto";
import { configuredTestUrl, requireEmptyTestDatabase, sanitized } from "./mysql-safety.mjs";
import { createDatabaseClient } from "../../dist/config/database-client.js";
import { RoleRepository, SessionRepository, UserRepository } from "../../dist/repositories/index.js";
import { AuthenticationService } from "../../dist/services/authentication.service.js";
import { createAccessTokens } from "../../dist/utils/access-token.js";

const mysql = process.env.RUN_AUTH_MYSQL === "1" ? describe : describe.skip;
mysql("isolated MySQL authentication transactions", () => {
  let db, roleId;
  const fixtureEmails = [];
  const password = "synthetic database fixture password";
  const tokens = createAccessTokens(randomBytes(32).toString("hex"), "mysql-fixture", "mysql-fixture");
  const input = () => {
    const email = randomUUID() + "@example.invalid";
    fixtureEmails.push(email);
    return { email, name: "Isolated fixture", password, confirmPassword: password };
  };
  function stores(client) {
    return { users: new UserRepository(client), roles: new RoleRepository(client), sessions: new SessionRepository(client) };
  }
  function service(transaction = (run) => db.$transaction((tx) => run(stores(tx)))) {
    return new AuthenticationService({ ...stores(db), transaction, tokens, bcryptCost: 10, sessionLifetimeSeconds: 900 });
  }

  beforeAll(() => sanitized(async () => {
    if (process.env.RUN_RBAC_MYSQL === "1") throw new Error("Run isolated database suites separately.");
    const url = configuredTestUrl();
    db = createDatabaseClient(url);
    await requireEmptyTestDatabase(db, url);
    const role = await db.role.create({ data: { name: "USER" }, select: { id: true } });
    roleId = role.id;
  }));
  afterAll(() => sanitized(async () => {
    if (!db) return;
    try {
      if (!roleId) return;
      await db.$transaction(async (tx) => {
        const users = await tx.user.findMany({ where: { roleId, email: { in: fixtureEmails } }, select: { id: true } });
        const ids = users.map(({ id }) => id);
        await tx.session.deleteMany({ where: { userId: { in: ids } } });
        await tx.userApproval.deleteMany({ where: { userId: { in: ids } } });
        await tx.user.deleteMany({ where: { id: { in: ids } } });
        await tx.role.delete({ where: { id: roleId } });
      });
    } finally { await db.$disconnect(); }
  }), 15000);

  test("competing registration creates one user and one approval; a controlled failure rolls back both", () => sanitized(async () => {
    const data = input(), auth = service();
    const results = await Promise.allSettled([
      auth.register(data), auth.register({ ...data, email: data.email.toUpperCase() }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find((result) => result.status === "rejected")?.reason?.status).toBe(409);
    const row = await db.user.findUnique({
      where: { email: data.email },
      select: { roleId: true, emailVerifiedAt: true, approvalStatus: true, approvals: {
        select: { status: true, attemptNumber: true, submittedData: true },
      } },
    });
    expect(row).toEqual({ roleId, emailVerifiedAt: null, approvalStatus: "PENDING",
      approvals: [{ status: "PENDING", attemptNumber: 1, submittedData: { email: data.email, name: data.name } }] });
    const rollback = input(), abort = new Error("controlled registration rollback");
    const failing = service((run) => db.$transaction(async (tx) => { await run(stores(tx)); throw abort; }));
    await expect(failing.register(rollback)).rejects.toBe(abort);
    expect(await db.user.count({ where: { email: rollback.email } })).toBe(0);
    expect(await db.userApproval.count({ where: { user: { email: rollback.email } } })).toBe(0);
  }), 15000);

  test("real session ownership, concurrent login, update rollback, stale eligibility and revocation", () => sanitized(async () => {
    const auth = service(), data = input();
    const { id } = await auth.register(data);
    await db.user.update({ where: { id }, data: { emailVerifiedAt: new Date(), approvalStatus: "APPROVED" } });
    const sessions = await Promise.all([auth.login(data), auth.login(data)]);
    const principals = await Promise.all(sessions.map(({ accessToken }) => auth.authenticate(accessToken.token)));
    expect(new Set(principals.map(({ sessionId }) => sessionId)).size).toBe(2);
    expect(await db.session.count({ where: { userId: id } })).toBe(2);

    const stamp = new Date(0);
    await db.user.update({ where: { id }, data: { lastLoginAt: stamp } });
    const abort = new Error("controlled session insertion failure");
    const failing = service((run) => db.$transaction((tx) => {
      const real = stores(tx), create = real.sessions.create.bind(real.sessions);
      real.sessions.create = async (record) => { await create(record); throw abort; };
      return run(real);
    }));
    await expect(failing.login(data)).rejects.toBe(abort);
    expect(await db.user.findUnique({ where: { id }, select: { lastLoginAt: true } })).toEqual({ lastLoginAt: stamp });
    expect(await db.session.count({ where: { userId: id } })).toBe(2);

    const another = await auth.register(input());
    const wrongOwner = tokens.sign(another.id, principals[0].sessionId, new Date(Date.now() + 60000)).token;
    await expect(auth.authenticate(wrongOwner)).rejects.toMatchObject({ status: 401 });
    await expect(auth.revokeSession({ userId: another.id, sessionId: principals[0].sessionId })).resolves.toBe(false);
    await expect(auth.revokeSession(principals[0])).resolves.toBe(true);
    await expect(auth.authenticate(sessions[0].accessToken.token)).rejects.toMatchObject({ status: 401 });
    await expect(auth.authenticate(sessions[1].accessToken.token)).resolves.toMatchObject({ userId: id });

    const stale = service(async (run) => {
      await db.user.update({ where: { id }, data: { accountStatus: "SUSPENDED" } });
      return db.$transaction((tx) => run(stores(tx)));
    });
    await expect(stale.login(data)).rejects.toMatchObject({ status: 403 });
    await expect(auth.authenticate(sessions[1].accessToken.token)).rejects.toMatchObject({ status: 403 });
    expect(await db.session.count({ where: { userId: id } })).toBe(2);
  }), 20000);
});
