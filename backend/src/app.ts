import { randomUUID } from "node:crypto";
import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { healthRouter } from "./routes/health.routes.js";

export const app = express();

app.use((_request, response, next) => {
  const requestId = randomUUID();
  response.locals.requestId = requestId;
  response.setHeader("X-Request-Id", requestId);
  next();
});
app.use(helmet());
app.use(cors({ origin: new URL(env.FRONTEND_ORIGIN).origin, credentials: true }));
app.use("/api/v1/health", healthRouter);

app.use((_request, response) => {
  response.status(404).json({
    success: false,
    message: "Route not found",
    error: { code: "NOT_FOUND", details: null },
    requestId: response.locals.requestId,
  });
});

const handleError: ErrorRequestHandler = (_error, _request, response, next) => {
  if (response.headersSent) {
    next(_error);
    return;
  }

  const { requestId } = response.locals;
  logger.error("Unhandled API error", { requestId });
  response.status(500).json({
    success: false,
    message: "Unexpected API error",
    error: { code: "INTERNAL_ERROR", details: null },
    requestId,
  });
};
app.use(handleError);
