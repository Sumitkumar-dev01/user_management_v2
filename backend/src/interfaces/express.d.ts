import type { AuthenticatedPrincipal } from "./authorization.js";

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      authenticatedPrincipal?: AuthenticatedPrincipal;
    }
  }
}

export {};
