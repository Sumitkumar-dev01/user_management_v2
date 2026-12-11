import { expect, jest, test } from "@jest/globals";
import express from "express";
import request from "supertest";

process.env.DATABASE_URL = "mysql://test@127.0.0.1:1/test";
const { createApp } = await import("../../dist/app.js");
const { logger } = await import("../../dist/config/logger.js");
const { createAuthorizationMiddleware, errorHandler, requestContext } = await import("../../dist/middlewares/index.js");
const { AuthorizationService, PermissionService } = await import("../../dist/services/index.js");
logger.silent = true;

function fixture(principal, memberships, mode, required) {
  const accounts = {
    findAuthorizationAccount: async (id) => ({
      id, role: { id: 100, name: "USER" }, accountStatus: "ACTIVE", approvalStatus: "APPROVED",
      emailVerifiedAt: new Date(), deletedAt: null,
    }),
  };
  const permissionService = new PermissionService({ listForRole: memberships });
  const guards = createAuthorizationMiddleware(new AuthorizationService(accounts, permissionService, {}));
  const handler = jest.fn((_request, response) => response.sendStatus(204));
  const app = express();
  app.use(requestContext);
  app.use((req, _res, next) => {
    req.authenticatedPrincipal = principal;
    next();
  });
  const scope = () => ({ kind: "account", userId: 1 });
  const guard = mode === "all" ? guards.requireAllPermissions(required, scope) :
    mode === "any" ? guards.requireAnyPermission(required, scope) : guards.requirePermission("self:read", scope);
  app.get("/profile", guards.requireRole("USER"), guard, handler);
  app.use(errorHandler);
  return { app, handler };
}

test("missing identity or spoofed identity headers return 401 and never reach the controller", async () => {
  const memberships = jest.fn();
  const { app, handler } = fixture(undefined, memberships);
  const response = await request(app).get("/profile").set("X-User-ID", "1").set("X-Role", "SUPER_ADMIN").expect(401);
  expect(response.body.error.code).toBe("UNAUTHENTICATED");
  expect(response.body.requestId).toBe(response.headers["x-request-id"]);
  expect(memberships).not.toHaveBeenCalled();
  expect(handler).not.toHaveBeenCalled();
});

test("missing grants return 403 and an authoritative grant reaches the controller", async () => {
  const memberships = jest.fn()
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ id: 1, name: "self:read", resource: "self", action: "read" }]);
  const { app, handler } = fixture({ userId: 1 }, memberships);
  await request(app).get("/profile").expect(403);
  expect(handler).not.toHaveBeenCalled();
  await request(app).get("/profile").expect(204);
  expect(handler).toHaveBeenCalledTimes(1);
});

test("dependency errors pass through centralized handling without exposing details", async () => {
  const { app, handler } = fixture({ userId: 1 }, async () => { throw new Error("internal fixture failure"); });
  const response = await request(app).get("/profile").expect(500);
  expect(response.body.error.code).toBe("INTERNAL_ERROR");
  expect(response.text).not.toContain("internal fixture failure");
  expect(handler).not.toHaveBeenCalled();
});

test.each([
  ["get", "/api/v1/roles"],
  ["get", "/api/v1/roles/1"],
  ["get", "/api/v1/permissions"],
  ["get", "/api/v1/roles/1/permissions"],
  ["put", "/api/v1/roles/1/permissions"],
])("production app does not mount %s %s", async (method, path) => {
  await request(createApp(async () => true))[method](path).set("X-User-ID", "1").set("X-Role", "SUPER_ADMIN").expect(404);
});

test.each([["all", 403], ["any", 204]])("%s guard snapshots its configured permissions", async (mode, status) => {
  const required = ["self:read", "self:update"];
  const grants = jest.fn().mockResolvedValue([{ id: 1, name: "self:read", resource: "self", action: "read" }]);
  const { app, handler } = fixture({ userId: 1 }, grants, mode, required);
  required.splice(0, required.length, ...(mode === "all" ? ["self:read"] : ["self:update"]));
  await request(app).get("/profile").expect(status);
  expect(handler).toHaveBeenCalledTimes(status === 204 ? 1 : 0);
});

test.each([["all", []], ["any", ["self:read", "unsupported:grant"]]])(
  "%s guard denies invalid requirements before consulting grants", async (mode, required) => {
    const grants = jest.fn();
    const { app, handler } = fixture({ userId: 1 }, grants, mode, required);
    await request(app).get("/profile").expect(403);
    expect(grants).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  },
);
