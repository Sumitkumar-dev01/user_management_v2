import type { Prisma } from "../generated/prisma/client.js";
import type { AuthorizationAccountReader, InitialSuperAdminRecord } from "../interfaces/index.js";

export class UserRepository implements AuthorizationAccountReader {
  constructor(private readonly db: Prisma.TransactionClient) {}

  findAuthorizationAccount(id: number) {
    return this.db.user.findUnique({
      where: { id },
      select: {
        id: true, role: { select: { id: true, name: true } }, accountStatus: true,
        approvalStatus: true, emailVerifiedAt: true, deletedAt: true,
      },
    });
  }

  findByEmail(email: string) {
    return this.db.user.findUnique({ where: { email }, select: { id: true } });
  }

  async existsForRole(roleId: number) {
    return Boolean(await this.db.user.findFirst({ where: { roleId }, select: { id: true } }));
  }

  createInitialSuperAdmin(data: InitialSuperAdminRecord) {
    return this.db.user.create({ data, select: { id: true } });
  }
}
