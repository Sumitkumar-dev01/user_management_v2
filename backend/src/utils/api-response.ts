import type { Response } from "express";
import type { AppError } from "../errors/index.js";
import type { ApiFailure, ApiSuccess, Pagination } from "../interfaces/index.js";

export function sendSuccess<T>(
  response: Response, message: string, data: T, status = 200, pagination?: Pagination,
) {
  if (status === 204) return response.status(204).end();
  const body: ApiSuccess<T> = { success: true, message, data, pagination };
  return response.status(status).json(body);
}

export function sendError(response: Response, error: AppError, requestId: string) {
  const body: ApiFailure = {
    success: false,
    message: error.message,
    error: { code: error.code, details: error.details ?? null },
    requestId,
  };
  return response.status(error.status).json(body);
}
