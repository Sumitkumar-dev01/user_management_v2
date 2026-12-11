import { afterAll, beforeAll, describe, expect, test } from "@jest/globals";
import { setTimeout as delay } from "node:timers/promises";
import { configuredTestUrl, requireEmptyTestDatabase, sanitized } from "./mysql-safety.mjs";
import { createDatabaseClient } from "../../dist/config/database-client.js";
import { PERMISSION_NAMES, ROLE_NAMES } from "../../dist/constants/rbac.js";
import { runRbacSeed } from "../../dist/config/rbac-seed.js";
import { inspectRbacCatalog, initializeRbac } from "../../dist/services/rbac-initialization.service.js";
import { bootstrapFirstSuperAdmin } from "../../dist/services/super-admin-bootstrap.service.js";
import { RbacCatalogRepository, RoleRepository, UserRepository } from "../../dist/repositories/index.js";

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function bounded(promise) {
  const timer = new AbortController();
  try {
    return await Promise.race([
      promise,
      delay(4000, undefined, { signal: timer.signal }).then(() => { throw new Error("Lock checkpoint timed out."); }),
    ]);
  } finally {
    timer.abort();
  }
}

const mysql = process.env.RUN_RBAC_MYSQL === "1" ? describe : describe.skip;
mysql("isolated MySQL RBAC transactions", () => {
  let db;
  let ownedCatalog;
  const createdUserIds = [];
  const input = (label) => ({
    name: "Isolated bootstrap", email: label + "@example.invalid", password: "synthetic-isolated-password",
  });

  beforeAll(() => sanitized(async () => {
    const url = configuredTestUrl();
    db = createDatabaseClient(url);
    await requireEmptyTestDatabase(db, url);
  }), 15000);

  afterAll(() => sanitized(async () => {
    if (!db) return;
    try {
      if (ownedCatalog) {
        await db.$transaction(async (tx) => {
          await tx.user.deleteMany({ where: { id: { in: createdUserIds } } });
          const { roleIds, permissionIds } = ownedCatalog;
          await tx.rolePermission.deleteMany({
            where: { roleId: { in: roleIds }, permissionId: { in: permissionIds } },
          });
          await tx.permission.deleteMany({ where: { id: { in: permissionIds } } });
          await tx.role.deleteMany({ where: { id: { in: roleIds } } });
        });
      }
    } finally {
      await db.$disconnect();
    }
  }), 15000);

  test("seed rolls back, serializes initialization, preserves removals, and rejects inconsistency", () => sanitized(async () => {
    const abort = new Error("controlled seed rollback");
    await expect(db.$transaction(async (tx) => {
      await initializeRbac(new RbacCatalogRepository(tx));
      throw abort;
    })).rejects.toBe(abort);
    expect(await db.role.count()).toBe(0);
    expect(await db.permission.count()).toBe(0);
    expect(await db.rolePermission.count()).toBe(0);

    const results = await Promise.allSettled([runRbacSeed(db), runRbacSeed(db)]);
    if (results.some((result) => result.status === "fulfilled" && result.value.status === "created")) {
      const [roles, permissions] = await Promise.all([
        db.role.findMany({ where: { name: { in: ROLE_NAMES } }, select: { id: true } }),
        db.permission.findMany({ where: { name: { in: PERMISSION_NAMES } }, select: { id: true } }),
      ]);
      ownedCatalog = {
        roleIds: roles.map(({ id }) => id), permissionIds: permissions.map(({ id }) => id),
      };
    }
    for (const result of results) if (result.status === "rejected") throw result.reason;
    expect(results.map(({ value }) => value.status).sort()).toEqual(["created", "initialized"]);
    expect(await db.role.count()).toBe(3);
    expect(await db.permission.count()).toBe(31);
    expect(await db.rolePermission.count()).toBe(39);

    await db.rolePermission.deleteMany({
      where: { role: { name: "ADMIN" }, permission: { name: "user:delete" } },
    });
    expect(await runRbacSeed(db)).toMatchObject({
      status: "initialized", editableDifferences: [{ role: "ADMIN", permission: "user:delete" }],
    });
    expect(await db.rolePermission.count()).toBe(38);
    await db.rolePermission.deleteMany({
      where: { role: { name: "USER" }, permission: { name: "self:read" } },
    });
    try {
      await expect(runRbacSeed(db)).rejects.toMatchObject({ status: 409 });
      expect(await db.rolePermission.count()).toBe(37);
    } finally {
      const role = await db.role.findUnique({ where: { name: "USER" }, select: { id: true } });
      const permission = await db.permission.findUnique({ where: { name: "self:read" }, select: { id: true } });
      await db.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
    }
    expect((await inspectRbacCatalog(new RbacCatalogRepository(db))).status).toBe("initialized");
  }), 45000);

  test("real rollback removes the inserted account and releases the role lock before concurrent bootstraps", () => sanitized(async () => {
    if (!ownedCatalog) throw new Error("Seed verification must finish before bootstrap verification.");
    const transaction = (operation, observeLock = (lock) => lock()) => db.$transaction(async (tx) => {
      const role = new RoleRepository(tx);
      const users = new UserRepository(tx);
      const [{ id }] = await tx.$queryRaw`SELECT CONNECTION_ID() AS id`;
      return operation({
        roles: { lockByName: (name) => observeLock(() => role.lockByName(name), id) },
        users, catalog: new RbacCatalogRepository(tx),
      });
    }, { isolationLevel: "ReadCommitted", timeout: 15000 });
    const rollback = input("rollback");
    const abort = new Error("controlled bootstrap rollback");
    await expect(bootstrapFirstSuperAdmin(rollback, rollback.email, (run) => transaction(async (repos) => {
      const record = await run(repos);
      createdUserIds.push(record.id);
      expect(await repos.users.existsForRole((await repos.roles.lockByName("SUPER_ADMIN")).id)).toBe(true);
      throw abort;
    }))).rejects.toBe(abort);
    expect(await db.user.count()).toBe(0);

    const acquired = deferred();
    const attempted = deferred();
    const release = deferred();
    let secondAcquired = false;
    const launch = (label, hook) => {
      const credentials = input(label);
      return bootstrapFirstSuperAdmin(credentials, credentials.email, (run) => transaction(run, hook))
        .then((record) => {
          createdUserIds.push(record.id);
          return record;
        });
    };

    const first = launch("first", async (lock, connection) => {
      const role = await lock();
      acquired.resolve(connection);
      await release.promise;
      return role;
    });
    const firstResult = Promise.allSettled([first]);
    let secondResult;
    try {
      const firstConnection = await bounded(acquired.promise);
      secondResult = Promise.allSettled([launch("second", async (lock, connection) => {
        const pending = lock();
        attempted.resolve(connection);
        const role = await pending;
        secondAcquired = true;
        return role;
      })]);
      const secondConnection = await bounded(attempted.promise);
      expect(secondConnection).not.toBe(firstConnection);
      await delay(150);
      expect(secondAcquired).toBe(false);
    } finally {
      release.resolve();
      await Promise.all([firstResult, secondResult]);
    }

    const [winner] = await firstResult;
    const [contender] = await secondResult;
    if (winner.status === "rejected") throw winner.reason;
    if (contender.status === "rejected" && contender.reason?.status !== 409) throw contender.reason;
    expect(contender).toMatchObject({ status: "rejected", reason: { message: "A Super Admin already exists." } });
    expect(secondAcquired).toBe(true);
    expect(await db.user.count({ where: { role: { name: "SUPER_ADMIN" } } })).toBe(1);
  }), 45000);
});
