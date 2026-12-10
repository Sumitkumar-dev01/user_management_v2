import { Router } from "express";
import { isReady } from "../services/index.js";

export const healthRouter = Router();

healthRouter.get("/live", (_request, response) => {
  response.json({ success: true, message: "API is live", data: { status: "live" } });
});

healthRouter.get("/ready", async (_request, response) => {
  if (await isReady()) {
    response.json({ success: true, message: "API is ready", data: { status: "ready" } });
    return;
  }

  response.status(503).json({
    success: false,
    message: "One or more dependencies are unavailable",
    error: { code: "SERVICE_UNAVAILABLE", details: null },
    requestId: response.locals.requestId,
  });
});
