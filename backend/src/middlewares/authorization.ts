import type { Request, RequestHandler } from "express";
import type { PermissionName, RoleName } from "../constants/index.js";
import { UnauthorizedError } from "../errors/index.js";
import type { AuthorizationChecks, AuthorizationContext, AuthorizationScope } from "../interfaces/index.js";

type ScopeResolver = (request: Request) => AuthorizationScope;
type Check = (request: Request) => Promise<AuthorizationContext>;

export function createAuthorizationMiddleware(authorization: AuthorizationChecks) {
  function guard(check: Check): RequestHandler {
    return async (request, _response, next) => {
      if (!request.authenticatedPrincipal) throw new UnauthorizedError();
      await check(request);
      next();
    };
  }

  function permissionGuard(
    permissions: readonly PermissionName[], mode: "all" | "any", resolveScope?: ScopeResolver,
  ) {
    const required = Object.freeze([...permissions]);
    return guard((request) => authorization.requirePermissions(
      request.authenticatedPrincipal, required, mode, resolveScope?.(request),
    ));
  }

  return {
    requireRole: (...roles: RoleName[]) =>
      guard((request) => authorization.requireRole(request.authenticatedPrincipal, roles)),
    requirePermission: (permission: PermissionName, scope?: ScopeResolver) =>
      permissionGuard([permission], "all", scope),
    requireAllPermissions: (permissions: readonly PermissionName[], scope?: ScopeResolver) =>
      permissionGuard(permissions, "all", scope),
    requireAnyPermission: (permissions: readonly PermissionName[], scope?: ScopeResolver) =>
      permissionGuard(permissions, "any", scope),
  };
}
