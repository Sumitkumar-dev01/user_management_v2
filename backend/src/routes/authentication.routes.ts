import { Router, type RequestHandler } from "express";
import type { createAuthenticationController } from "../controllers/authentication.controller.js";
import { validateRequest } from "../middlewares/validate-request.js";
import { loginSchema, registerSchema } from "../validators/auth.validator.js";

export function createAuthenticationRouter(
  controller: ReturnType<typeof createAuthenticationController>,
  guards: {
    origin: RequestHandler; registrationIp: RequestHandler; loginIp: RequestHandler;
    loginAccount: RequestHandler; logoutSession: RequestHandler; csrf: RequestHandler;
  },
) {
  const router = Router();
  router.post("/register", guards.origin, guards.registrationIp, validateRequest({ body: registerSchema }), controller.register);
  router.post("/login", guards.origin, guards.loginIp, validateRequest({ body: loginSchema }), guards.loginAccount, controller.login);
  router.post("/logout", guards.origin, guards.logoutSession, guards.csrf, controller.logout);
  return router;
}
