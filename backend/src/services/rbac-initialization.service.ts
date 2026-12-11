import {
  DEFAULT_ROLE_PERMISSIONS, isAllowedMapping, isPermissionName, isRoleName,
  MANDATORY_ROLE_PERMISSIONS, PERMISSION_NAMES, ROLE_NAMES,
} from "../constants/index.js";
import { ConflictError } from "../errors/index.js";
import type { RbacCatalogRepository } from "../repositories/index.js";

type CatalogReader = Pick<RbacCatalogRepository, "snapshot">;

export async function inspectRbacCatalog(repository: CatalogReader) {
  const { roles, permissions, mappings } = await repository.snapshot();
  if (!roles.length && !permissions.length && !mappings.length) return { status: "empty" } as const;

  const roleNames = new Set(roles.map(({ name }) => name));
  const permissionsByName = new Map(permissions.map((permission) => [permission.name, permission]));
  const issues = [
    ...ROLE_NAMES.filter((name) => !roleNames.has(name)).map((name) => `missing role ${name}`),
    ...PERMISSION_NAMES.filter((name) => !permissionsByName.has(name))
      .map((name) => `missing permission ${name}`),
    ...PERMISSION_NAMES.filter((name) => {
      const permission = permissionsByName.get(name);
      return permission && `${permission.resource}:${permission.action}` !== name;
    }).map((name) => `invalid resource/action for ${name}`),
  ];
  const unexpectedRoles = roles.filter(({ name }) => !isRoleName(name)).length;
  const unexpectedPermissions = permissions.filter(({ name }) => !isPermissionName(name)).length;
  const unsupportedMappings = mappings.filter(({ role, permission }) =>
    !isRoleName(role.name) || !isPermissionName(permission.name) || !isAllowedMapping(role.name, permission.name)).length;
  if (unexpectedRoles) issues.push(`unexpected roles: ${unexpectedRoles}`);
  if (unexpectedPermissions) issues.push(`unexpected permissions: ${unexpectedPermissions}`);
  if (unsupportedMappings) issues.push(`unsupported mappings: ${unsupportedMappings}`);

  const assigned = new Set(mappings.map(({ role, permission }) => `${role.name}/${permission.name}`));
  for (const role of ROLE_NAMES) {
    for (const permission of MANDATORY_ROLE_PERMISSIONS[role]) {
      if (!assigned.has(`${role}/${permission}`)) issues.push(`missing mandatory grant ${role}/${permission}`);
    }
  }
  if (issues.length) return { status: "inconsistent", issues } as const;

  const editableDifferences = ROLE_NAMES.flatMap((role) =>
    DEFAULT_ROLE_PERMISSIONS[role].filter((permission) => !assigned.has(`${role}/${permission}`))
      .map((permission) => ({ role, permission })));
  return { status: "initialized", editableDifferences } as const;
}

export async function initializeRbac(repository: Pick<RbacCatalogRepository, "snapshot" | "initialize">) {
  const result = await inspectRbacCatalog(repository);
  if (result.status === "inconsistent") {
    throw new ConflictError(`RBAC catalog is inconsistent: ${result.issues.join("; ")}.`);
  }
  if (result.status === "initialized") return result;
  await repository.initialize({
    roles: ROLE_NAMES,
    permissions: PERMISSION_NAMES.map((name) => {
      const [resource, action] = name.split(":");
      return { name, resource, action };
    }),
    mappings: ROLE_NAMES.flatMap((role) =>
      DEFAULT_ROLE_PERMISSIONS[role].map((permission) => ({ role, permission }))),
  });
  return { status: "created" } as const;
}
