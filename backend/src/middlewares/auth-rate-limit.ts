import { createHash } from "node:crypto";
import type { RequestHandler } from "express";
import { TooManyRequestsError } from "../errors/index.js";
import type { AuthenticationRateLimiter, RateReservation } from "../interfaces/auth-rate-limit.js";
import type { ValidatedResponse } from "./validate-request.js";
import type { loginSchema } from "../validators/auth.validator.js";

function reserve(
  limiter: AuthenticationRateLimiter, key: string, limit: number, windowMs: number,
  setRetryAfter: (value: string) => void,
): RateReservation {
  const result = limiter.reserve(key, limit, windowMs);
  if ("retryAfter" in result) {
    setRetryAfter(String(result.retryAfter));
    throw new TooManyRequestsError();
  }
  return result;
}

export function limitAuthIp(
  limiter: AuthenticationRateLimiter, operation: "register" | "login", limit: number, windowMs: number,
): RequestHandler {
  return (request, response, next) => {
    reserve(limiter, `${operation}:ip:${request.ip ?? "unknown"}`, limit, windowMs,
      (value) => response.setHeader("Retry-After", value)).finish(true);
    next();
  };
}

export function limitLoginAccount(limiter: AuthenticationRateLimiter): RequestHandler {
  return (_request, response, next) => {
    const validated = (response as ValidatedResponse<{ body: typeof loginSchema }>).locals.validated;
    const key = createHash("sha256").update(validated.body.email).digest("hex");
    const reservation = reserve(limiter, `login:account:${key}`, 5, 15 * 60_000,
      (value) => response.setHeader("Retry-After", value));
    response.once("finish", () => reservation.finish(response.statusCode === 401 || response.statusCode === 403));
    // An aborted connection cannot erase a pending password attempt.
    response.once("close", () => reservation.finish(!response.writableFinished));
    next();
  };
}
