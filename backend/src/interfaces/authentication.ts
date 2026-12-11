import type { RoleName } from "../constants/index.js";
import type { RoleRepository, SessionRepository, UserRepository } from "../repositories/index.js";
import type { createAccessTokens } from "../utils/access-token.js";

export interface RegistrationRecord {
  roleId: number;
  name: string;
  email: string;
  passwordHash: string;
  accountStatus: "ACTIVE";
  approvalStatus: "PENDING";
  emailVerifiedAt: null;
  approvals: { create: {
    attemptNumber: 1;
    status: "PENDING";
    submittedData: { name: string; email: string };
  } };
}

export interface SessionPrincipal {
  readonly userId: number;
  readonly roleId: number;
  readonly role: RoleName;
  readonly sessionId: string;
  readonly access: "full" | "restricted";
}

export interface AuthenticationStores {
  roles: Pick<RoleRepository, "findByName">;
  users: Pick<UserRepository,
    "findByEmail" | "registerRegularUser" | "findLoginCredentials" | "recordLogin" | "findAuthorizationAccount">;
  sessions: Pick<SessionRepository, "create" | "find" | "revoke">;
}

export interface AuthenticationDependencies extends AuthenticationStores {
  transaction<T>(operation: (stores: AuthenticationStores) => Promise<T>): Promise<T>;
  tokens: ReturnType<typeof createAccessTokens>;
  sessionLifetimeSeconds: number;
  bcryptCost?: number;
  issueCsrf?: (sessionId: string, accessExpiry: Date, now: Date) => string;
  clock?: () => Date;
}
