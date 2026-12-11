import type { Prisma } from "../generated/prisma/client.js";
import type { AuthorizationAccountReader, InitialSuperAdminRecord, RegistrationRecord } from "../interfaces/index.js";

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

  findLoginCredentials(email: string) {
    return this.db.user.findUnique({
      where: { email },
      select: {
        id: true, name: true, email: true, passwordHash: true, version: true,
        role: { select: { id: true, name: true } }, accountStatus: true,
        approvalStatus: true, emailVerifiedAt: true, deletedAt: true,
      },
    });
  }

  recordLogin(account: NonNullable<Awaited<ReturnType<UserRepository["findLoginCredentials"]>>>, now: Date) {
    return this.db.user.updateMany({
      where: {
        id: account.id, version: account.version, passwordHash: account.passwordHash,
        roleId: account.role.id, approvalStatus: account.approvalStatus, accountStatus: "ACTIVE",
        emailVerifiedAt: { not: null }, deletedAt: null,
      },
      data: { lastLoginAt: now },
    });
  }

  registerRegularUser(data: RegistrationRecord) {
    return this.db.user.create({
      data,
      select: { id: true, name: true, email: true, accountStatus: true, approvalStatus: true },
    });
  }

  async existsForRole(roleId: number) {
    return Boolean(await this.db.user.findFirst({ where: { roleId }, select: { id: true } }));
  }

  createInitialSuperAdmin(data: InitialSuperAdminRecord) {
    return this.db.user.create({ data, select: { id: true } });
  }
}
