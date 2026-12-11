import { Router } from "express";
import type { createHealthController } from "../controllers/health.controller.js";

export function createHealthRouter(controller: ReturnType<typeof createHealthController>) {
  const router = Router();
  router.get("/live", controller.getLiveness);
  router.get("/ready", controller.getReadiness);
  return router;
}
