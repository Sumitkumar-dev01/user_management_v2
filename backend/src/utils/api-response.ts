import type { Response } from "express";
import { type AppError, ValidationError } from "../errors/index.js";
import type { ApiFailure, ApiSuccess, Pagination } from "../interfaces/index.js";

export function sendSuccess<T>(
  response: Response, message: string, data: T, status = 200, pagination?: Pagination,
) {
  if (status === 204) return response.status(204).end();
  const body: ApiSuccess<T> = { success: true, message, data, pagination };
  return response.status(status).json(body);
}

const publicCodes = new Set([
  "BAD_REQUEST", "UNAUTHENTICATED", "FORBIDDEN", "NOT_FOUND", "CONFLICT",
  "VALIDATION_ERROR", "RATE_LIMITED", "SERVICE_UNAVAILABLE", "PAYLOAD_TOO_LARGE", "UNSUPPORTED_MEDIA_TYPE",
]);

export function sendError(response: Response, error: AppError, requestId: string) {
  const operational = error.operational && publicCodes.has(error.code) &&
    Number.isInteger(error.status) && ((error.status >= 400 && error.status < 500) || error.status === 503);
  const body: ApiFailure = {
    success: false,
    message: operational ? error.publicMessage : "Unexpected API error",
    error: {
      code: operational ? error.code : "INTERNAL_ERROR",
      details: operational && error instanceof ValidationError ? error.details ?? null : null,
    },
    requestId,
  };
  return response.status(operational ? error.status : 500).json(body);
}
