import { Router } from "express";
import { ServiceUnavailableError } from "../errors/index.js";
import { isReady } from "../services/index.js";
import { sendSuccess } from "../utils/index.js";

export function createHealthRouter(checkReadiness = isReady) {
  const router = Router();

  router.get("/live", (_request, response) => {
    sendSuccess(response, "API is live", { status: "live" });
  });

  router.get("/ready", async (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    if (!await checkReadiness()) throw new ServiceUnavailableError();
    sendSuccess(response, "API is ready", { status: "ready" });
  });

  return router;
}
