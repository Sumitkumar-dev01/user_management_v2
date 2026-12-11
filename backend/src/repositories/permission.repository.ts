import type { Prisma } from "../generated/prisma/client.js";
import type { PermissionReader } from "../interfaces/index.js";
import { permissionSelect } from "./rbac-selects.js";

export class PermissionRepository implements PermissionReader {
  constructor(private readonly db: Prisma.TransactionClient) {}

  findByName(name: string) {
    return this.db.permission.findUnique({ where: { name }, select: permissionSelect });
  }

  findByIds(ids: readonly number[]) {
    return this.db.permission.findMany({ where: { id: { in: [...ids] } }, select: permissionSelect });
  }

  list() {
    return this.db.permission.findMany({ select: permissionSelect, orderBy: { name: "asc" } });
  }

  listForRole(roleId: number) {
    return this.db.permission.findMany({
      where: { roles: { some: { roleId } } }, select: permissionSelect, orderBy: { name: "asc" },
    });
  }

  async existsAll(ids: readonly number[]) {
    const uniqueIds = [...new Set(ids)];
    return (await this.db.permission.count({ where: { id: { in: uniqueIds } } })) === uniqueIds.length;
  }
}
