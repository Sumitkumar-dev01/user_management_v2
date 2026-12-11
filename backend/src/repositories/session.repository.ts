import type { Prisma } from "../generated/prisma/client.js";

export class SessionRepository {
  constructor(private readonly db: Prisma.TransactionClient) {}

  create(data: Pick<Prisma.SessionUncheckedCreateInput, "id" | "userId" | "expiresAt" | "ipAddress" | "userAgent">) {
    return this.db.session.create({ data, select: { id: true } });
  }

  find(sessionId: string) {
    return this.db.session.findUnique({
      where: { id: sessionId },
      select: { userId: true, expiresAt: true, revokedAt: true },
    });
  }

  revoke(sessionId: string, userId: number, now: Date) {
    return this.db.session.updateMany({
      where: { id: sessionId, userId, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now, revokeReason: "LOGOUT" },
    });
  }
}
