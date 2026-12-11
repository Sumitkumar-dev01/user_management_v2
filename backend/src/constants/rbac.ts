export const ROLES = {
  SUPER_ADMIN: "SUPER_ADMIN",
  ADMIN: "ADMIN",
  USER: "USER",
} as const;

export type RoleName = (typeof ROLES)[keyof typeof ROLES];
export const ROLE_NAMES = Object.values(ROLES);

export const ADMIN_PERMISSIONS = [
  "admin:create", "admin:read", "admin:update", "admin:delete", "admin:restore",
  "admin:suspend", "admin:deactivate", "admin:reactivate", "admin:revoke_sessions",
  "admin:resend_invitation",
] as const;

export const USER_PERMISSIONS = [
  "user:create", "user:read", "user:update", "user:delete", "user:restore",
  "user:suspend", "user:deactivate", "user:reactivate", "user:approve",
  "user:reject", "user:revoke_sessions", "user:resend_invitation",
] as const;

export const SELF_PERMISSIONS = [
  "self:read", "self:update", "self:change_password", "self:manage_sessions",
] as const;

export const PERMISSIONS = {
  SUPER_ADMIN_INVITE: "super_admin:invite",
  PERMISSION_READ: "permission:read",
  PERMISSION_UPDATE: "permission:update",
  ADMIN_AUDIT_READ: "admin_audit:read",
  USER_AUDIT_READ: "user_audit:read",
} as const;

export const PERMISSION_NAMES = [
  ...ADMIN_PERMISSIONS, ...USER_PERMISSIONS, ...SELF_PERMISSIONS, ...Object.values(PERMISSIONS),
] as const;
export type PermissionName = typeof PERMISSION_NAMES[number];

export const DEFAULT_ROLE_PERMISSIONS: Readonly<Record<RoleName, readonly PermissionName[]>> = {
  [ROLES.SUPER_ADMIN]: [
    ...ADMIN_PERMISSIONS, ...SELF_PERMISSIONS, PERMISSIONS.SUPER_ADMIN_INVITE,
    PERMISSIONS.PERMISSION_READ, PERMISSIONS.PERMISSION_UPDATE, PERMISSIONS.ADMIN_AUDIT_READ,
  ],
  [ROLES.ADMIN]: [...USER_PERMISSIONS, ...SELF_PERMISSIONS, PERMISSIONS.USER_AUDIT_READ],
  [ROLES.USER]: SELF_PERMISSIONS,
};

type RolePermissionPolicy = Readonly<Record<RoleName, readonly PermissionName[]>>;

// Initial grants currently match the assignment ceiling. Keep independent policy maps.
export const ALLOWED_ROLE_PERMISSIONS: RolePermissionPolicy = {
  [ROLES.SUPER_ADMIN]: [
    ...ADMIN_PERMISSIONS, ...SELF_PERMISSIONS, PERMISSIONS.SUPER_ADMIN_INVITE,
    PERMISSIONS.PERMISSION_READ, PERMISSIONS.PERMISSION_UPDATE, PERMISSIONS.ADMIN_AUDIT_READ,
  ],
  [ROLES.ADMIN]: [...USER_PERMISSIONS, ...SELF_PERMISSIONS, PERMISSIONS.USER_AUDIT_READ],
  [ROLES.USER]: SELF_PERMISSIONS,
};

export const MANDATORY_ROLE_PERMISSIONS: RolePermissionPolicy = {
  [ROLES.SUPER_ADMIN]: [
    ...SELF_PERMISSIONS, PERMISSIONS.PERMISSION_READ, PERMISSIONS.PERMISSION_UPDATE,
    PERMISSIONS.SUPER_ADMIN_INVITE,
  ],
  [ROLES.ADMIN]: SELF_PERMISSIONS,
  [ROLES.USER]: SELF_PERMISSIONS,
};

function editablePermissions(role: RoleName) {
  return ALLOWED_ROLE_PERMISSIONS[role].filter((permission) =>
    !MANDATORY_ROLE_PERMISSIONS[role].includes(permission));
}

export const EDITABLE_ROLE_PERMISSIONS: RolePermissionPolicy = {
  [ROLES.SUPER_ADMIN]: editablePermissions(ROLES.SUPER_ADMIN),
  [ROLES.ADMIN]: editablePermissions(ROLES.ADMIN),
  [ROLES.USER]: editablePermissions(ROLES.USER),
};

const knownRoles = new Set<string>(ROLE_NAMES);
const knownPermissions = new Set<string>(PERMISSION_NAMES);

export function isRoleName(value: string): value is RoleName {
  return knownRoles.has(value);
}

export function isPermissionName(value: string): value is PermissionName {
  return knownPermissions.has(value);
}

export function isAllowedMapping(role: RoleName, permission: PermissionName) {
  return isRoleName(role) && ALLOWED_ROLE_PERMISSIONS[role].includes(permission);
}

export function isEditableRole(role: RoleName) {
  return role === ROLES.ADMIN || role === ROLES.USER;
}
