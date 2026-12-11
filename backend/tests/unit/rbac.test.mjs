import { describe, expect, jest, test } from "@jest/globals";
import bcrypt from "bcrypt";
import { ALLOWED_ROLE_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, EDITABLE_ROLE_PERMISSIONS,
  MANDATORY_ROLE_PERMISSIONS, PERMISSION_NAMES, ROLE_NAMES, ROLES } from "../../dist/constants/index.js";
import { RbacCatalogRepository, UserRepository } from "../../dist/repositories/index.js";
import { AuthorizationService } from "../../dist/services/authorization.service.js";
import { PermissionService } from "../../dist/services/permission.service.js";
import { initializeRbac, inspectRbacCatalog } from "../../dist/services/rbac-initialization.service.js";
import { databaseClientOptions } from "../../dist/config/database-client.js";
import { runRbacSeed } from "../../dist/config/rbac-seed.js";
import { bootstrapFirstSuperAdmin } from "../../dist/services/super-admin-bootstrap.service.js";

function permission(name, id) {
  const [resource, action] = name.split(":");
  return { name, id, resource, action, description: null };
}

function catalogFixture() {
  const roles = [], permissions = [], mappings = [];
  const db = {
    role: {
      findMany: async () => roles,
      createMany: async ({ data }) => roles.push(...data.map(({ name }, i) => ({ name, id: i + 90 }))),
    },
    permission: {
      findMany: async () => permissions,
      createMany: async ({ data }) => permissions.push(...data.map((row, i) => ({ ...row, id: i + 400 }))),
    },
    rolePermission: {
      findMany: async (query) => {
        const names = query.where?.role?.name?.in;
        return names ? mappings.filter(({ role }) => names.includes(role.name)) : mappings;
      },
      createMany: async ({ data }) => mappings.push(...data.map(({ roleId, permissionId }) => ({
        role: roles.find(({ id }) => id === roleId),
        permission: permissions.find(({ id }) => id === permissionId),
      }))),
    },
  };
  return { catalog: new RbacCatalogRepository(db), roles, permissions, mappings };
}

describe("RBAC initialization", () => {
  test("policy sets have the approved counts and partition each allowed role", () => {
    expect(ROLE_NAMES).toEqual(["SUPER_ADMIN", "ADMIN", "USER"]);
    expect(new Set(PERMISSION_NAMES).size).toBe(31);
    const policies = [DEFAULT_ROLE_PERMISSIONS, ALLOWED_ROLE_PERMISSIONS,
      MANDATORY_ROLE_PERMISSIONS, EDITABLE_ROLE_PERMISSIONS];
    expect(ROLE_NAMES.map((role) => policies.map((policy) => policy[role].length)))
      .toEqual([[18, 18, 7, 11], [17, 17, 4, 13], [4, 4, 4, 0]]);
    expect(policies.map((policy) => ROLE_NAMES.reduce((total, role) => total + policy[role].length, 0)))
      .toEqual([39, 39, 15, 24]);
    for (const role of ROLE_NAMES) {
      const mandatory = MANDATORY_ROLE_PERMISSIONS[role];
      const editable = EDITABLE_ROLE_PERMISSIONS[role];
      expect(mandatory.every((grant) => DEFAULT_ROLE_PERMISSIONS[role].includes(grant))).toBe(true);
      expect(DEFAULT_ROLE_PERMISSIONS[role].every((grant) => ALLOWED_ROLE_PERMISSIONS[role].includes(grant))).toBe(true);
      expect(editable.some((grant) => mandatory.includes(grant))).toBe(false);
      expect(new Set([...mandatory, ...editable])).toEqual(new Set(ALLOWED_ROLE_PERMISSIONS[role]));
    }
  });

  test("real repository snapshot reports unexpected rows and unsupported mappings without echoing names", async () => {
    const { catalog, roles, permissions, mappings } = catalogFixture();
    await initializeRbac(catalog);
    const unexpected = { id: 999, name: "unexpected-private-marker" };
    roles.push(unexpected);
    permissions.push(permission("unapproved:identifier", 999));
    mappings.push({ role: unexpected, permission: permissions[0] });
    expect(await inspectRbacCatalog(catalog)).toEqual({
      status: "inconsistent",
      issues: ["unexpected roles: 1", "unexpected permissions: 1", "unsupported mappings: 1"],
    });
    await expect(initializeRbac(catalog)).rejects.toMatchObject({ status: 409 });
    expect(mappings).toHaveLength(40);
  });

  test("editable Super Admin removal is preserved while missing mandatory User grant is rejected", async () => {
    const { catalog, mappings } = catalogFixture();
    await initializeRbac(catalog);
    mappings.splice(mappings.findIndex(({ permission }) => permission.name === "admin:delete"), 1);
    await expect(initializeRbac(catalog)).resolves.toEqual({
      status: "initialized", editableDifferences: [{ role: "SUPER_ADMIN", permission: "admin:delete" }],
    });
    mappings.splice(mappings.findIndex(({ role, permission }) =>
      role.name === "USER" && permission.name === "self:read"), 1);
    await expect(inspectRbacCatalog(catalog)).resolves.toMatchObject({
      status: "inconsistent", issues: ["missing mandatory grant USER/self:read"],
    });
  });

  test("creates exactly three roles, 31 permissions, and 39 scoped mappings; reruns leave them intact", async () => {
    const { catalog, roles, permissions, mappings } = catalogFixture();
    await expect(initializeRbac(catalog)).resolves.toEqual({ status: "created" });
    expect(roles.map(({ name }) => name)).toEqual(["SUPER_ADMIN", "ADMIN", "USER"]);
    expect(new Set(permissions.map(({ name }) => name)).size).toBe(31);
    expect(mappings).toHaveLength(39);
    for (const [role, count, forbidden] of [
      ["SUPER_ADMIN", 18, /^user:|^user_audit:/],
      ["ADMIN", 17, /^admin:|^admin_audit:|^permission:|^super_admin:/],
      ["USER", 4, /^(?!self:)/],
    ]) {
      const entries = mappings.filter((entry) => entry.role.name === role);
      expect(entries).toHaveLength(count);
      expect(entries.some((entry) => forbidden.test(entry.permission.name))).toBe(false);
    }
    await expect(initializeRbac(catalog)).resolves.toEqual({ status: "initialized", editableDifferences: [] });
    expect(mappings).toHaveLength(39);
  });

  test("preserves missing editable mappings and reports them", async () => {
    const { catalog, mappings } = catalogFixture();
    await initializeRbac(catalog);
    mappings.splice(mappings.findIndex(({ role, permission }) =>
      role.name === "ADMIN" && permission.name === "user:delete"), 1);
    await expect(initializeRbac(catalog)).resolves.toEqual({
      status: "initialized", editableDifferences: [{ role: "ADMIN", permission: "user:delete" }],
    });
    expect(mappings).toHaveLength(38);
  });

  test.each(["partial", "protected missing", "invalid assignment"])("refuses a %s catalog", async (kind) => {
    const { catalog, roles, permissions, mappings } = catalogFixture();
    await initializeRbac(catalog);
    if (kind === "partial") permissions.pop();
    else if (kind === "protected missing") {
      mappings.splice(mappings.findIndex(({ role, permission }) =>
        role.name === "SUPER_ADMIN" && permission.name === "permission:update"), 1);
    }
    else mappings.push({ role: roles[2], permission: permissions[0] });
    const count = mappings.length;
    await expect(initializeRbac(catalog)).rejects.toMatchObject({ status: 409 });
    expect(mappings).toHaveLength(count);
  });
});

describe("Super Admin bootstrap", () => {
  const input = { name: " Example Admin ", email: " ADMIN@example.invalid ", password: "local-test-only-123" };

  async function bootstrapFixture() {
    const { catalog, roles } = catalogFixture();
    await initializeRbac(catalog);
    const accounts = [];
    const repositories = {
      catalog,
      roles: { lockByName: jest.fn(async (name) => roles.find((role) => role.name === name)) },
      users: {
        findByEmail: async (email) => accounts.find((account) => account.email === email),
        existsForRole: async (roleId) => accounts.some((account) => account.roleId === roleId),
        createInitialSuperAdmin: jest.fn(async (data) => {
          accounts.push({ id: accounts.length + 1, ...data });
          return { id: accounts.length };
        }),
      },
    };
    // Model a database transaction holding the shared role lock through commit.
    let lock = Promise.resolve();
    const transaction = (run) => {
      const result = lock.then(() => run(repositories));
      lock = result.catch(() => undefined);
      return result;
    };
    return { accounts, repositories, transaction, roles };
  }

  test("normalizes identity, hashes at bcrypt cost 12, and returns only the ID", async () => {
    const { accounts, transaction } = await bootstrapFixture();
    await expect(bootstrapFirstSuperAdmin(input, input.email, transaction)).resolves.toEqual({ id: 1 });
    expect(accounts[0]).toMatchObject({ name: "Example Admin", email: "admin@example.invalid", roleId: 90 });
    expect(bcrypt.getRounds(accounts[0].passwordHash)).toBe(12);
    expect(await bcrypt.compare(input.password, accounts[0].passwordHash)).toBe(true);
    expect(accounts[0]).not.toHaveProperty("password");
    expect(accounts[0]).toMatchObject({
      accountStatus: "ACTIVE", approvalStatus: "NOT_REQUIRED", emailVerifiedAt: expect.any(Date),
    });
  });

  test("repository persists the service lifecycle record and selects only the ID", async () => {
    const { accounts, transaction } = await bootstrapFixture();
    await bootstrapFirstSuperAdmin(input, input.email, transaction);
    const { id, ...record } = accounts[0];
    const create = jest.fn().mockResolvedValue({ id });
    const repo = new UserRepository({ user: { create } });
    await expect(repo.createInitialSuperAdmin(record)).resolves.toEqual({ id });
    expect(create).toHaveBeenCalledWith({ data: record, select: { id: true } });
  });

  test("rejects missing mailbox attestation before persistence", async () => {
    const transaction = jest.fn();
    await expect(bootstrapFirstSuperAdmin(input, undefined, transaction)).rejects.toMatchObject({ status: 400 });
    expect(transaction).not.toHaveBeenCalled();
  });

  test.each(["DEACTIVATED", "DELETED"])("a %s privileged account blocks bootstrap", async (accountStatus) => {
    const { accounts, roles, transaction, repositories } = await bootstrapFixture();
    accounts.push({
      id: 42, roleId: roles[0].id, email: "existing@example.invalid", accountStatus,
      deletedAt: accountStatus === "DELETED" ? new Date() : null,
    });
    await expect(bootstrapFirstSuperAdmin(input, input.email, transaction)).rejects.toMatchObject({ status: 409 });
    expect(repositories.users.createInitialSuperAdmin).not.toHaveBeenCalled();
  });

  test("rejects malformed email, short password, and a password exceeding 72 UTF-8 bytes", async () => {
    const transaction = jest.fn();
    for (const bad of [{ email: "bad" }, { password: "short" }, { password: "😀".repeat(19) }]) {
      await expect(bootstrapFirstSuperAdmin({ ...input, ...bad }, input.email, transaction)).rejects.toMatchObject({ name: "ZodError" });
    }
    expect(transaction).not.toHaveBeenCalled();
  });

  test("requires the initialized Super Admin role", async () => {
    const { transaction, repositories } = await bootstrapFixture();
    repositories.roles.lockByName.mockResolvedValue(undefined);
    await expect(bootstrapFirstSuperAdmin(input, input.email, transaction)).rejects.toThrow("Initialize the RBAC catalog");
    expect(repositories.users.createInitialSuperAdmin).not.toHaveBeenCalled();
  });

  test("a duplicate email cannot elevate an account or replace its credentials", async () => {
    const { transaction, accounts, repositories, roles } = await bootstrapFixture();
    const existing = { id: 1, email: input.email.trim().toLowerCase(), roleId: roles[2].id, passwordHash: "unchanged" };
    accounts.push(existing);
    await expect(bootstrapFirstSuperAdmin(input, input.email, transaction)).rejects.toThrow("already uses this email");
    expect(accounts).toEqual([existing]);
    expect(repositories.users.createInitialSuperAdmin).not.toHaveBeenCalled();
  });

  test("concurrent bootstrap requests allow one first account and reject any second account", async () => {
    const { accounts, transaction, repositories } = await bootstrapFixture();
    const result = await Promise.allSettled([
      bootstrapFirstSuperAdmin(input, input.email, transaction),
      bootstrapFirstSuperAdmin({ ...input, email: "another@example.invalid" }, "another@example.invalid", transaction),
    ]);
    expect(result.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(result.find(({ status }) => status === "rejected").reason.message).toBe("A Super Admin already exists.");
    expect(accounts).toHaveLength(1);
    expect(repositories.roles.lockByName).toHaveBeenCalledTimes(2);
  });
});

describe("permissions and authorization", () => {
  const accounts = [ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.USER, ROLES.ADMIN, ROLES.SUPER_ADMIN].map((name, i) => ({
    id: i + 1, role: { id: i + 20, name }, accountStatus: "ACTIVE", emailVerifiedAt: new Date(),
    approvalStatus: name === ROLES.USER ? "APPROVED" : "NOT_REQUIRED", deletedAt: null,
  }));
  // Deliberately misassign permissions to prove membership cannot bypass policy.
  const grants = ["admin:update", "user:delete", "self:update", "permission:update", "super_admin:invite"]
    .concat(["self:read", "self:change_password", "self:manage_sessions"])
    .map((name, id) => permission(name, id + 1));
  const make = (entries = grants) => {
    const reader = {
      listForRole: jest.fn(async () => entries),
      findByIds: async (ids) => entries.filter(({ id }) => ids.includes(id)),
    };
    const permissions = new PermissionService(reader);
    const users = { findAuthorizationAccount: async (id) => accounts.find((account) => account.id === id) ?? null };
    const roles = { findById: async (id) => accounts.find((account) => account.role.id === id)?.role ?? null };
    return { reader, permissions, service: new AuthorizationService(users, permissions, roles) };
  };

  test("membership uses current database results, rejects unknown and empty checks, and propagates outages", async () => {
    const { reader, permissions } = make([...grants, permission("made:up", 50)]);
    await expect(permissions.hasPermission(20, "admin:update")).resolves.toBe(true);
    await expect(permissions.hasPermission(20, "admin:delete")).resolves.toBe(false);
    await expect(permissions.hasPermission(20, "made:up")).resolves.toBe(false);
    await expect(permissions.hasAllPermissions(20, ["admin:update", "user:delete"])).resolves.toBe(true);
    await expect(permissions.hasAllPermissions(20, ["admin:update", "admin:delete"])).resolves.toBe(false);
    await expect(permissions.hasAnyPermission(20, ["admin:delete", "admin:update"])).resolves.toBe(true);
    await expect(permissions.hasAnyPermission(20, ["made:up", "admin:delete"])).resolves.toBe(false);
    await expect(permissions.hasAllPermissions(20, [])).resolves.toBe(false);
    await expect(permissions.hasAnyPermission(20, [])).resolves.toBe(false);
    reader.listForRole.mockResolvedValueOnce([]);
    await expect(permissions.hasPermission(20, "admin:update")).resolves.toBe(false);
    reader.listForRole.mockRejectedValueOnce(new Error("failure"));
    await expect(permissions.hasPermission(20, "admin:update")).rejects.toThrow("failure");
  });

  test.each([
    [1, "admin:update", 2, true],
    [1, "user:delete", 3, false],
    [1, "admin:update", 5, false],
    [2, "user:delete", 3, true],
    [4, "user:delete", 3, true],
    [2, "admin:update", 4, false],
    [2, "admin:update", 1, false],
    [3, "admin:update", 2, false],
    [3, "self:update", 3, true],
    [3, "self:update", 2, false],
    [1, "admin:delete", 2, false],
  ])("checks the role, permission, and target (%s %s %s)", async (actor, operation, target, granted) => {
    const { service } = make();
    const result = service.requirePermissions({ userId: actor }, [operation], "all", { kind: "account", userId: target });
    if (granted) await expect(result).resolves.toMatchObject({ actorId: actor });
    else await expect(result).rejects.toMatchObject({ status: 403 });
  });

  test("requires trustworthy identity and explicit resource scope", async () => {
    const { service } = make();
    await expect(service.requireRole(undefined, ["ADMIN"])).rejects.toMatchObject({ status: 401 });
    await expect(service.requireRole({ userId: 999 }, ["ADMIN"])).rejects.toMatchObject({ status: 401 });
    await expect(service.requirePermissions({ userId: 1 }, ["admin:update"], "all")).rejects.toMatchObject({ status: 403 });
    await expect(service.requirePermissions({ userId: 1 }, ["admin:update"], "all",
      { kind: "role", role: "ADMIN" })).rejects.toMatchObject({ status: 403 });
  });

  test("denies unknown roles, deleted actors, malformed principals and cross-user self-service", async () => {
    const { permissions } = make();
    const sameRole = { ...accounts[2], id: 6 };
    const unknown = { ...accounts[2], id: 7, role: { id: 99, name: "UNKNOWN" } };
    const deleted = { ...accounts[2], id: 8, deletedAt: new Date() };
    const service = new AuthorizationService({
      findAuthorizationAccount: async (id) => [...accounts, sameRole, unknown, deleted].find((a) => a.id === id),
    }, permissions, {});
    const check = (principal, userId, required = ["self:update"]) =>
      service.requirePermissions(principal, required, "all", { kind: "account", userId });
    await expect(check({ userId: 3 }, 6)).rejects.toMatchObject({ status: 403 });
    await expect(check({ userId: 7 }, 7)).rejects.toMatchObject({ status: 403 });
    await expect(check({ userId: 8 }, 8)).rejects.toMatchObject({ status: 403 });
    await expect(check({ userId: "3" }, 3)).rejects.toMatchObject({ status: 401 });
    await expect(check({ userId: 3 }, 3, [])).rejects.toMatchObject({ status: 403 });
    await expect(check({ userId: 3 }, 3, ["unknown:grant"])).rejects.toMatchObject({ status: 403 });
  });

  test("protects role assignments and Super Admin invitations", async () => {
    const { service } = make();
    const principal = { userId: 1 };
    await expect(service.authorizePermissionReplacement(principal, 21, [2, 3, 6, 7, 8])).resolves.toMatchObject({ actorId: 1 });
    await expect(service.authorizePermissionReplacement(principal, 22, [3, 6, 7, 8])).resolves.toMatchObject({ actorId: 1 });
    await expect(service.authorizePermissionReplacement(principal, 21, [3, 6, 7, 8])).resolves.toMatchObject({ actorId: 1 });
    await expect(service.authorizePermissionReplacement(principal, 21, [])).rejects.toMatchObject({ status: 403 });
    await expect(service.authorizePermissionReplacement(principal, 21, [2, 3, 6, 7])).rejects.toMatchObject({ status: 403 });
    await expect(service.authorizePermissionReplacement(principal, 21, [1, 3, 6, 7, 8])).rejects.toMatchObject({ status: 403 });
    await expect(service.authorizePermissionReplacement(principal, 20, [3])).rejects.toMatchObject({ status: 403 });
    await expect(service.authorizePermissionReplacement(principal, 21, [999])).rejects.toMatchObject({ status: 403 });
    await expect(service.authorizePermissionReplacement({ userId: 2 }, 22, [3])).rejects.toMatchObject({ status: 403 });
    const scope = { kind: "role", role: "SUPER_ADMIN" };
    await expect(service.requirePermissions(principal, ["super_admin:invite"], "all", scope)).resolves.toBeTruthy();
    await expect(service.requirePermissions({ userId: 2 }, ["super_admin:invite"], "any", scope)).rejects.toMatchObject({ status: 403 });
  });
});

describe("seed transaction retry contract", () => {
  test("retries recognized conflicts under Serializable isolation and stops after three attempts", async () => {
    const error = Object.assign(new Error("synthetic contention"), { code: "P2034" });
    const transaction = jest.fn().mockRejectedValue(error);
    await expect(runRbacSeed({ $transaction: transaction })).rejects.toBe(error);
    expect(transaction).toHaveBeenCalledTimes(3);
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "Serializable", timeout: 15000,
    });
  });

  test("does not retry arbitrary failures", async () => {
    const error = new Error("synthetic dependency failure");
    const transaction = jest.fn().mockRejectedValue(error);
    await expect(runRbacSeed({ $transaction: transaction })).rejects.toBe(error);
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});

describe("database connection option parity", () => {
  const base = "mysql://fixture@127.0.0.1:1/fixture";
  test("preserves ordinary local defaults and translates the CLI connect timeout in seconds", () => {
    expect(databaseClientOptions(base)).toMatchObject({
      host: "127.0.0.1", port: 1, database: "fixture", ssl: false,
      connectTimeout: 2000, acquireTimeout: 2000, socketTimeout: 2000, connectionLimit: 5,
    });
    expect(databaseClientOptions(base + "?sslaccept=strict&connect_timeout=3")).toMatchObject({
      ssl: true, connectTimeout: 3000, acquireTimeout: 2000,
    });
  });

  test.each([
    ["sslcert=synthetic-cert", "Unsupported runtime MySQL TLS configuration."],
    ["sslaccept=accept_invalid_certs", "Unsupported runtime MySQL TLS configuration."],
    ["sslaccept=strict&ssl=false", "Unsupported runtime MySQL TLS configuration."],
    ["connect_timeout=0", "Invalid runtime MySQL connect timeout."],
    ["connect_timeout=2&connect_timeout=3", "Invalid runtime MySQL connect timeout."],
  ])("fails closed for unsupported or ambiguous option %s", (query, diagnostic) => {
    expect(() => databaseClientOptions(base + "?" + query)).toThrow(diagnostic);
  });
});
