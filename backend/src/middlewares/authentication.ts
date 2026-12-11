import type { Request, RequestHandler } from "express";
import { ACCESS_COOKIE } from "../config/auth-cookie.js";
import { ForbiddenError, UnauthorizedError } from "../errors/index.js";
import type { AuthenticationService } from "../services/authentication.service.js";
import type { createCsrfCredentials } from "../utils/csrf.js";

const restrictedOperations = new Set(["status:read", "approval:resubmit", "logout"] as const);
type RestrictedOperation = "status:read" | "approval:resubmit" | "logout";

export function requireAuthOrigin(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    const origin = request.get("Origin");
    if (!origin || !allowed.has(origin)) throw new ForbiddenError();
    next();
  };
}

export function sessionPrincipal(request: Request) {
  if (!request.sessionPrincipal) throw new UnauthorizedError();
  return request.sessionPrincipal;
}

export function authenticateSession(
  service: Pick<AuthenticationService, "authenticate">, operation?: RestrictedOperation,
): RequestHandler {
  return async (request, _response, next) => {
    const token: unknown = request.cookies?.[ACCESS_COOKIE];
    if (typeof token !== "string" || token.length > 2048 ||
        !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) throw new UnauthorizedError();
    const principal = await service.authenticate(token);
    if (principal.access === "restricted" && (!operation || !restrictedOperations.has(operation))) {
      throw new ForbiddenError();
    }
    request.sessionPrincipal = principal;
    request.authenticatedPrincipal = principal;
    next();
  };
}

export function requireSessionCsrf(credentials: Pick<ReturnType<typeof createCsrfCredentials>, "verify">): RequestHandler {
  return (request, _response, next) => {
    const principal = sessionPrincipal(request);
    const token = request.get("X-CSRF-Token");
    if (!token || !credentials.verify(token, principal.sessionId)) throw new ForbiddenError();
    next();
  };
}
