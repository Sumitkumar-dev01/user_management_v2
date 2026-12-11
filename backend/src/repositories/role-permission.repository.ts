import type { Prisma } from "../generated/prisma/client.js";

export class RolePermissionRepository {
  constructor(private readonly db: Prisma.TransactionClient) {}

  list(roleId: number) {
    return this.db.rolePermission.findMany({ where: { roleId }, orderBy: { permissionId: "asc" } });
  }

  async has(roleId: number, permissionId: number) {
    return Boolean(await this.db.rolePermission.findUnique({
      where: { roleId_permissionId: { roleId, permissionId } }, select: { roleId: true },
    }));
  }
}
