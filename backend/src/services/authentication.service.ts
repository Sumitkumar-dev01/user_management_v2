import { isIP } from "node:net";
import { randomUUID } from "node:crypto";
import { isRoleName, MAX_SESSION_SECONDS, ROLES } from "../constants/index.js";
import type { LoginInput, RegisterInput } from "../dto/index.js";
import { ConflictError, ForbiddenError, ServiceUnavailableError, UnauthorizedError } from "../errors/index.js";
import type { AuthenticationDependencies, SessionPrincipal } from "../interfaces/index.js";
import { comparePassword, hashPassword } from "../utils/index.js";
import { accountAccess } from "./account-eligibility.service.js";

// A syntactically valid cost-12 dummy hash for requests with no usable credential record.

const bcryptHashPattern = /^\$2[ab]\$1[0-4]\$[./A-Za-z0-9]{53}$/;

export class AuthenticationService {
  constructor(private readonly deps: AuthenticationDependencies) {
    if (!Number.isSafeInteger(deps.sessionLifetimeSeconds) ||
      deps.sessionLifetimeSeconds < 1 || deps.sessionLifetimeSeconds > MAX_SESSION_SECONDS) {
      throw new Error("Invalid session lifetime");
    }
  }

  private now() {
    return this.deps.clock?.() ?? new Date();
  }

  async register(input: RegisterInput) {
    const email = input.email.trim().toLowerCase();
    if (await this.deps.users.findByEmail(email)) throw new ConflictError();
    const passwordHash = await hashPassword(input.password, this.deps.bcryptCost);
    try {
      return await this.deps.transaction(async ({ roles, users }) => {
        const role = await roles.findByName(ROLES.USER);
        if (!role || role.name !== ROLES.USER) throw new ServiceUnavailableError();
        return users.registerRegularUser({
          roleId: role.id, name: input.name, email, passwordHash,
          accountStatus: "ACTIVE", approvalStatus: "PENDING", emailVerifiedAt: null,
          approvals: { create: { attemptNumber: 1, status: "PENDING", submittedData: { name: input.name, email } } },
        });
      });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") throw new ConflictError();
      throw error;
    }
  }

  async login(input: LoginInput, metadata: { ipAddress?: string; userAgent?: string } = {}) {
    const account = await this.deps.users.findLoginCredentials(input.email.trim().toLowerCase());
    const credential = account?.passwordHash;
    const usable = credential && bcryptHashPattern.test(credential);
    const dummyHash = `$2b$${this.deps.bcryptCost ?? 12}$` + ".".repeat(53);
    const matches = await comparePassword(input.password, usable ? credential : dummyHash);
    if (!account || !usable || !matches) throw new UnauthorizedError();
    const access = accountAccess(account);
    const role = account.role.name;
    if (access === "denied" || !isRoleName(role)) throw new ForbiddenError();

    const now = this.now();
    const id = randomUUID();
    const expiresAt = new Date(now.getTime() + this.deps.sessionLifetimeSeconds * 1000);
    const accessToken = this.deps.tokens.sign(account.id, id, expiresAt, now);
    const csrfCredential = this.deps.issueCsrf?.(id, accessToken.expiresAt, now);
    await this.deps.transaction(async ({ users, sessions }) => {
      if ((await users.recordLogin(account, now)).count !== 1) throw new ForbiddenError();
      await sessions.create({
        id, userId: account.id, expiresAt,
        ipAddress: metadata.ipAddress && isIP(metadata.ipAddress) ? metadata.ipAddress : undefined,
        userAgent: metadata.userAgent?.slice(0, 512),
      });
    });
    return { accessToken, csrfCredential, user: {
      id: account.id, name: account.name, email: account.email, role,
      approvalStatus: account.approvalStatus, accountStatus: account.accountStatus, access,
    } };
  }

  async authenticate(token: string): Promise<SessionPrincipal> {
    const now = this.now();
    const { userId, sessionId } = this.deps.tokens.verify(token, now);
    const [session, account] = await Promise.all([
      this.deps.sessions.find(sessionId),
      this.deps.users.findAuthorizationAccount(userId),
    ]);
    if (!session || session.userId !== userId || session.revokedAt || session.expiresAt <= now || !account) {
      throw new UnauthorizedError();
    }
    const access = accountAccess(account);
    const role = account.role.name;
    if (access === "denied" || !isRoleName(role)) throw new ForbiddenError();
    return { userId, sessionId, roleId: account.role.id, role, access };
  }

  async logout(token: string) {
    const now = this.now();
    const { sessionId, userId } = this.deps.tokens.verify(token, now);
    return this.revokeSession({ sessionId, userId });
  }

  async revokeSession(principal: Pick<SessionPrincipal, "sessionId" | "userId">) {
    return (await this.deps.sessions.revoke(principal.sessionId, principal.userId, this.now())).count === 1;
  }
}
