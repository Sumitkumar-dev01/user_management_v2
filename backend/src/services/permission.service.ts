import { isPermissionName } from "../constants/index.js";
import type { PermissionDto } from "../dto/index.js";
import type { PermissionReader } from "../interfaces/index.js";

/** Database grant membership only. Protected operations must use AuthorizationService. */
export class PermissionService {
  constructor(private readonly permissions: PermissionReader) {}

  async effectivePermissions(roleId: number) {
    return (await this.permissions.listForRole(roleId)).filter((permission) =>
      isPermissionName(permission.name) && permission.name === `${permission.resource}:${permission.action}`);
  }

  async resolvePermissions(ids: readonly number[]): Promise<PermissionDto[] | null> {
    const distinct = [...new Set(ids)];
    const permissions = await this.permissions.findByIds(distinct);
    return permissions.length === distinct.length ? permissions : null;
  }

  hasPermission(roleId: number, permission: string) {
    return this.hasAllPermissions(roleId, [permission]);
  }

  async hasAllPermissions(roleId: number, required: readonly string[]) {
    if (!Array.isArray(required) || !required.length || !required.every(isPermissionName)) return false;
    const grants = new Set((await this.effectivePermissions(roleId)).map(({ name }) => name));
    return required.every((name) => grants.has(name));
  }

  async hasAnyPermission(roleId: number, required: readonly string[]) {
    if (!Array.isArray(required) || !required.length || !required.every(isPermissionName)) return false;
    const grants = new Set((await this.effectivePermissions(roleId)).map(({ name }) => name));
    return required.some((name) => grants.has(name));
  }
}
