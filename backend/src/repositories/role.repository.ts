import type { Prisma } from "../generated/prisma/client.js";
import { permissionSelect, roleSelect } from "./rbac-selects.js";

export class RoleRepository {
  constructor(private readonly db: Prisma.TransactionClient) {}

  findByName(name: string) {
    return this.db.role.findUnique({ where: { name }, select: roleSelect });
  }

  findById(id: number) {
    return this.db.role.findUnique({ where: { id }, select: roleSelect });
  }

  list() {
    return this.db.role.findMany({ select: roleSelect, orderBy: { name: "asc" } });
  }

  findWithPermissions(id: number) {
    return this.db.role.findUnique({
      where: { id },
      select: { ...roleSelect, permissions: {
        select: { permission: { select: permissionSelect } },
        orderBy: { permission: { name: "asc" } },
      } },
    });
  }

  async lockByName(name: string) {
    const [role] = await this.db.$queryRaw<{ id: number; name: string }[]>`
      SELECT id, name FROM roles WHERE name = ${name} FOR UPDATE
    `;
    return role;
  }
}
