import type { RbacCatalogInitialization } from "../interfaces/index.js";
import type { Prisma } from "../generated/prisma/client.js";

export class RbacCatalogRepository {
  constructor(private readonly db: Prisma.TransactionClient) {}

  async snapshot() {
    const roles = await this.db.role.findMany({ select: { id: true, name: true } });
    const permissions = await this.db.permission.findMany({
      select: { id: true, name: true, resource: true, action: true },
    });
    const mappings = await this.db.rolePermission.findMany({
      select: { role: { select: { name: true } }, permission: { select: { name: true } } },
    });
    return { roles, permissions, mappings };
  }

  async initialize(catalog: RbacCatalogInitialization) {
    await this.db.role.createMany({ data: catalog.roles.map((name) => ({ name })) });
    await this.db.permission.createMany({ data: [...catalog.permissions] });
    const { roles, permissions } = await this.snapshot();
    const roleIds = new Map(roles.map(({ id, name }) => [name, id]));
    const permissionIds = new Map(permissions.map(({ id, name }) => [name, id]));

    function requiredId(ids: Map<string, number>, name: string) {
      const id = ids.get(name);
      if (id === undefined) throw new Error("RBAC initialization lost a catalog record");
      return id;
    }

    await this.db.rolePermission.createMany({
      data: catalog.mappings.map(({ role, permission }) => ({
        roleId: requiredId(roleIds, role),
        permissionId: requiredId(permissionIds, permission),
      })),
    });
  }
}
