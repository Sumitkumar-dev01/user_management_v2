import {
  isAllowedMapping, isEditableRole, isPermissionName, isRoleName, MANDATORY_ROLE_PERMISSIONS, PERMISSIONS, ROLES,
  type PermissionName, type RoleName,
} from "../constants/index.js";
import type { RoleDto } from "../dto/index.js";
import { ForbiddenError, UnauthorizedError } from "../errors/index.js";
import type {
  AuthenticatedPrincipal, AuthorizationAccountReader, AuthorizationChecks,
  AuthorizationContext, AuthorizationScope,
} from "../interfaces/index.js";
import type { PermissionService } from "./permission.service.js";

const roleScopedOperations = new Set<PermissionName>([
  "admin:create", "admin:read", "admin:resend_invitation",
  "user:create", "user:read", "user:resend_invitation",
]);

type ResolvedScope = { kind: "account"; userId: number; role: RoleName } | { kind: "role"; role: RoleName };

function scopeAllows(context: AuthorizationContext, permission: PermissionName, scope?: ResolvedScope) {
  if (permission === PERMISSIONS.PERMISSION_READ) return scope === undefined || scope.kind === "role";
  if (permission === PERMISSIONS.PERMISSION_UPDATE) return scope?.kind === "role" && isEditableRole(scope.role);
  if (permission === PERMISSIONS.SUPER_ADMIN_INVITE) {
    return scope?.kind === "role" && scope.role === ROLES.SUPER_ADMIN;
  }
  if (permission === PERMISSIONS.ADMIN_AUDIT_READ || permission === PERMISSIONS.USER_AUDIT_READ) {
    const targetRole = permission === PERMISSIONS.ADMIN_AUDIT_READ ? ROLES.ADMIN : ROLES.USER;
    return scope?.role === targetRole;
  }
  if (permission.startsWith("self:")) return scope?.kind === "account" && scope.userId === context.actorId;
  if (!scope || (scope.kind === "role" && !roleScopedOperations.has(permission))) return false;
  if (permission.startsWith("admin:")) return scope.role === ROLES.ADMIN;
  if (permission.startsWith("user:")) return scope.role === ROLES.USER;
  return false;
}

export class AuthorizationService implements AuthorizationChecks {
  constructor(
    private readonly accounts: AuthorizationAccountReader,
    private readonly permissions: PermissionService,
    private readonly roles: { findById(id: number): Promise<RoleDto | null> },
  ) {}

  private async actor(principal: AuthenticatedPrincipal | undefined): Promise<AuthorizationContext> {
    if (!principal || !Number.isSafeInteger(principal.userId) || principal.userId < 1) throw new UnauthorizedError();
    const account = await this.accounts.findAuthorizationAccount(principal.userId);
    if (!account) throw new UnauthorizedError();
    if (!isRoleName(account.role.name) || account.deletedAt || !account.emailVerifiedAt ||
        account.accountStatus !== "ACTIVE") throw new ForbiddenError();
    const requiredApproval = account.role.name === ROLES.USER ? "APPROVED" : "NOT_REQUIRED";
    if (account.approvalStatus !== requiredApproval) throw new ForbiddenError();
    return { actorId: account.id, roleId: account.role.id, role: account.role.name };
  }

  private async resolveScope(scope?: AuthorizationScope): Promise<ResolvedScope | undefined> {
    if (scope === undefined) return;
    if (scope?.kind === "role" && isRoleName(scope.role)) return scope;
    if (scope?.kind === "account" && Number.isSafeInteger(scope.userId) && scope.userId > 0) {
      const target = await this.accounts.findAuthorizationAccount(scope.userId);
      if (target && isRoleName(target.role.name)) return { ...scope, role: target.role.name };
    }
    throw new ForbiddenError();
  }

  async requireRole(principal: AuthenticatedPrincipal | undefined, roles: readonly RoleName[]) {
    const context = await this.actor(principal);
    if (!Array.isArray(roles) || !roles.length || !roles.every(isRoleName) || !roles.includes(context.role)) throw new ForbiddenError();
    return context;
  }

  async requirePermissions(
    principal: AuthenticatedPrincipal | undefined,
    required: readonly PermissionName[],
    mode: "all" | "any",
    scope?: AuthorizationScope,
  ) {
    const context = await this.actor(principal);
    if (!Array.isArray(required) || !required.length || !required.every(isPermissionName) ||
        (mode !== "all" && mode !== "any")) throw new ForbiddenError();
    const resolved = await this.resolveScope(scope);
    const allowed = required.filter((permission) => isPermissionName(permission) &&
      isAllowedMapping(context.role, permission) && scopeAllows(context, permission, resolved));

    const granted = mode === "all"
      ? allowed.length === required.length && await this.permissions.hasAllPermissions(context.roleId, allowed)
      : await this.permissions.hasAnyPermission(context.roleId, allowed);
    if (!granted) throw new ForbiddenError();
    return context;
  }

  async authorizePermissionReplacement(
    principal: AuthenticatedPrincipal | undefined,
    roleId: number,
    permissionIds: readonly number[],
  ) {
    await this.requireRole(principal, [ROLES.SUPER_ADMIN]);
    if (!Number.isSafeInteger(roleId) || roleId < 1 || !Array.isArray(permissionIds) ||
        !permissionIds.every((id) => Number.isSafeInteger(id) && id > 0)) throw new ForbiddenError();
    const target = await this.roles.findById(roleId);
    if (!target || !isRoleName(target.name) || !isEditableRole(target.name)) throw new ForbiddenError();
    const targetRole = target.name;
    const context = await this.requirePermissions(principal, [PERMISSIONS.PERMISSION_UPDATE], "all",
      { kind: "role", role: targetRole });
    const permissions = await this.permissions.resolvePermissions(permissionIds);
    if (!permissions || permissions.some(({ name, resource, action }) => name !== `${resource}:${action}` ||
      !isPermissionName(name) || !isAllowedMapping(targetRole, name))) throw new ForbiddenError();
    const effective = new Set(permissions.map(({ name }) => name));
    if (!MANDATORY_ROLE_PERMISSIONS[targetRole].every((name) => effective.has(name))) throw new ForbiddenError();
    return context;
  }
}
