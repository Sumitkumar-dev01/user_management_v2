import { accessCookieScope } from "./auth-cookie.js";
import { createAuthenticationRateLimiter } from "./auth-rate-limit.js";
import { env } from "./env.js";
import { createAuthenticationController } from "../controllers/authentication.controller.js";
import { limitAuthIp, limitLoginAccount } from "../middlewares/auth-rate-limit.js";
import { authenticateSession, requireAuthOrigin, requireSessionCsrf } from "../middlewares/authentication.js";
import { createAuthenticationRouter } from "../routes/authentication.routes.js";
import { createCsrfCredentials } from "../utils/csrf.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { AuthenticationDependencies, AuthenticationStores } from "../interfaces/index.js";
import { RoleRepository, SessionRepository, UserRepository } from "../repositories/index.js";
import { AuthenticationService } from "../services/index.js";
import { createAccessTokens } from "../utils/index.js";
import { prisma } from "./database.js";

export function createAuthenticationService(config: {
  secret: string;
  issuer: string;
  audience: string;
  sessionLifetimeSeconds: number;
  bcryptCost?: number;
  issueCsrf?: (sessionId: string, accessExpiry: Date, now: Date) => string;
}, override?: Pick<AuthenticationDependencies, keyof AuthenticationStores | "transaction">) {
  const stores = (db: Prisma.TransactionClient): AuthenticationStores => ({
    roles: new RoleRepository(db),
    sessions: new SessionRepository(db),
    users: new UserRepository(db),
  });

  return new AuthenticationService({
    ...(override ?? {
      ...stores(prisma),
      transaction: (operation) => prisma.$transaction((tx) => operation(stores(tx))),
    }),
    tokens: createAccessTokens(config.secret, config.issuer, config.audience),
    sessionLifetimeSeconds: config.sessionLifetimeSeconds,
    bcryptCost: config.bcryptCost,
    issueCsrf: config.issueCsrf,
  });
}

export function composeAuthentication(override?: Pick<AuthenticationDependencies, keyof AuthenticationStores | "transaction">) {
  const csrf = createCsrfCredentials(env.CSRF_SIGNING_SECRET, env.CSRF_SECONDS);
  const settings = {
    secret: env.JWT_ACCESS_SECRET, issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE,
    sessionLifetimeSeconds: env.AUTH_SESSION_SECONDS, bcryptCost: env.BCRYPT_COST, issueCsrf: csrf.sign,
  };
  const service = createAuthenticationService(settings, override);
  const limiter = createAuthenticationRateLimiter(env.AUTH_RATE_CAPACITY, env.AUTH_RATE_SWEEP_SECONDS * 1000);
  return createAuthenticationRouter(createAuthenticationController(service, accessCookieScope(env.NODE_ENV === "production")), {
    origin: requireAuthOrigin(env.FRONTEND_ORIGIN),
    registrationIp: limitAuthIp(limiter, "register", 5, 60 * 60_000),
    loginIp: limitAuthIp(limiter, "login", env.AUTH_LOGIN_IP_LIMIT, 15 * 60_000),
    loginAccount: limitLoginAccount(limiter),
    logoutSession: authenticateSession(service, "logout"),
    csrf: requireSessionCsrf(csrf),
  });
}
