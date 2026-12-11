import type { AuthenticatedPrincipal } from "./authorization.js";

import type { SessionPrincipal } from "./authentication.js";

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      sessionPrincipal?: SessionPrincipal;
      authenticatedPrincipal?: AuthenticatedPrincipal;
    }
  }
}

export {};
