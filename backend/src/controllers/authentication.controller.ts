import type { CookieOptions, RequestHandler } from "express";
import { ACCESS_COOKIE } from "../config/auth-cookie.js";
import { UnauthorizedError } from "../errors/index.js";
import { sessionPrincipal } from "../middlewares/authentication.js";
import type { ValidatedResponse } from "../middlewares/validate-request.js";
import type { AuthenticationService } from "../services/authentication.service.js";
import { sendSuccess } from "../utils/index.js";
import type { loginSchema, registerSchema } from "../validators/auth.validator.js";

export function createAuthenticationController(
  service: Pick<AuthenticationService, "register" | "login" | "revokeSession">, scope: CookieOptions,
) {
  const register: RequestHandler = async (_request, response) => {
    const { body } = (response as ValidatedResponse<{ body: typeof registerSchema }>).locals.validated;
    const { id, name, email, accountStatus, approvalStatus } = await service.register(body);
    sendSuccess(response, "Account registered", { id, name, email, accountStatus, approvalStatus }, 201);
  };
  const login: RequestHandler = async (request, response) => {
    const { body } = (response as ValidatedResponse<{ body: typeof loginSchema }>).locals.validated;
    const { accessToken, csrfCredential, user } = await service.login(body, {
      ipAddress: request.ip, userAgent: request.get("User-Agent"),
    });
    response.cookie(ACCESS_COOKIE, accessToken.token, {
      ...scope, maxAge: Math.max(0, accessToken.expiresAt.getTime() - Date.now()),
    });
    const { id, name, email, role, approvalStatus, accountStatus, access } = user;
    sendSuccess(response, "Signed in", { user: { id, name, email, role, approvalStatus, accountStatus, access }, csrfCredential });
  };
  const logout: RequestHandler = async (request, response) => {
    if (!await service.revokeSession(sessionPrincipal(request))) throw new UnauthorizedError();
    response.clearCookie(ACCESS_COOKIE, scope);
    sendSuccess(response, "Signed out", {});
  };
  return { register, login, logout };
}
