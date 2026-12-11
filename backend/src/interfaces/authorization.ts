import type { PermissionName, RoleName } from "../constants/index.js";
import type { PermissionDto } from "../dto/index.js";
import type { AccountStatus, ApprovalStatus } from "../generated/prisma/enums.js";

export interface AuthenticatedPrincipal {
  readonly userId: number;
}

export interface RbacCatalogInitialization {
  roles: readonly RoleName[];
  permissions: readonly { name: PermissionName; resource: string; action: string }[];
  mappings: readonly { role: RoleName; permission: PermissionName }[];
}

export interface InitialSuperAdminRecord {
  name: string;
  email: string;
  roleId: number;
  passwordHash: string;
  accountStatus: "ACTIVE";
  approvalStatus: "NOT_REQUIRED";
  emailVerifiedAt: Date;
}

export interface AuthorizationAccount {
  id: number;
  role: { id: number; name: string };
  accountStatus: AccountStatus;
  approvalStatus: ApprovalStatus;
  emailVerifiedAt: Date | null;
  deletedAt: Date | null;
}

export interface AuthorizationContext {
  actorId: number;
  roleId: number;
  role: RoleName;
}

export type AuthorizationScope =
  | { kind: "account"; userId: number }
  | { kind: "role"; role: RoleName };

export interface AuthorizationAccountReader {
  findAuthorizationAccount(id: number): Promise<AuthorizationAccount | null>;
}

export interface PermissionReader {
  findByIds(ids: readonly number[]): Promise<PermissionDto[]>;
  listForRole(roleId: number): Promise<PermissionDto[]>;
}

export interface AuthorizationChecks {
  requireRole(principal: AuthenticatedPrincipal | undefined, roles: readonly RoleName[]): Promise<AuthorizationContext>;
  requirePermissions(
    principal: AuthenticatedPrincipal | undefined,
    permissions: readonly PermissionName[],
    mode: "all" | "any",
    scope?: AuthorizationScope,
  ): Promise<AuthorizationContext>;
}
