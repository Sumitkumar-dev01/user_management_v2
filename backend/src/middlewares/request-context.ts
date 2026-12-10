import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { logger } from "../config/logger.js";

export const requestContext: RequestHandler = (request, response, next) => {
  const start = performance.now();
  request.requestId = randomUUID();
  response.setHeader("X-Request-ID", request.requestId);
  response.once("finish", () => {
    const routePath: unknown = request.route?.path;
    logger.info("HTTP request", {
      requestId: request.requestId,
      method: request.method,
      path: typeof routePath === "string" ? routePath : "(unmatched)",
      status: response.statusCode,
      durationMs: Math.round(performance.now() - start),
    });
  });
  next();
};
