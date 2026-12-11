import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { logger } from "../config/logger.js";
import {
  AppError, BadRequestError, ConflictError, InternalServerError,
  NotFoundError, ServiceUnavailableError, ValidationError,
} from "../errors/index.js";
import { Prisma } from "../generated/prisma/client.js";
import { sendError } from "../utils/index.js";

function approvedHttpError(status: number, code: string, publicMessage: string) {
  return new AppError(status, code, publicMessage, true, undefined, publicMessage);
}

function isPoolAcquireTimeout(error: Prisma.PrismaClientKnownRequestError) {
  // Prisma 7 wraps the MariaDB driver's numeric errno in the adapter error cause.
  if (error.code !== "P2010") return false;
  const adapter = error.meta?.driverAdapterError;
  if (!adapter || typeof adapter !== "object" || !("cause" in adapter)) return false;
  const cause = adapter.cause;
  return Boolean(cause && typeof cause === "object" && "kind" in cause && cause.kind === "mysql" &&
    "originalCode" in cause && (cause.originalCode === "45028" || cause.originalCode === 45028));
}

function diagnosticCategory(error: unknown) {
  if (error instanceof Prisma.PrismaClientInitializationError) return "database_initialization";
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (isPoolAcquireTimeout(error)) return "database_pool_acquisition";
    return "database_request";
  }
  if (error instanceof Prisma.PrismaClientValidationError) return "database_query_validation";
  if (error instanceof AppError) return "application_error";
  if (error instanceof TypeError) return "runtime_type";
  if (error instanceof RangeError) return "runtime_range";
  return error instanceof Error ? "runtime_error" : "non_error_throw";
}

const databaseUnavailable = new Set(["P1000", "P1001", "P1002", "P1008", "P1017", "P2024", "P2037"]);

function normalizeError(error: unknown): AppError {
  if (error instanceof AppError) return error.operational ? error : new InternalServerError();
  if (error instanceof ZodError) {
    return new ValidationError(error.issues.map((issue) => ({
      location: "request", path: "", code: issue.code,
    })));
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (["P2002", "P2003", "P2034"].includes(error.code)) return new ConflictError();
    if (error.code === "P2025") return approvedHttpError(404, "NOT_FOUND", "Record not found");
    if ((databaseUnavailable.has(error.code) || isPoolAcquireTimeout(error))) return new ServiceUnavailableError();
  }
  if (error instanceof Prisma.PrismaClientInitializationError) return new ServiceUnavailableError();
  if (error instanceof Error && "type" in error) {
    if (error.type === "entity.parse.failed") return approvedHttpError(400, "BAD_REQUEST", "Malformed JSON request body");
    if (error.type === "entity.too.large") return approvedHttpError(413, "PAYLOAD_TOO_LARGE", "Request body is too large");
    if (error.type === "charset.unsupported" || error.type === "encoding.unsupported") {
      return approvedHttpError(415, "UNSUPPORTED_MEDIA_TYPE", "Unsupported request body encoding");
    }
    if (error.type === "request.aborted" || error.type === "request.size.invalid") return new BadRequestError();
  }
  return new InternalServerError();
}

export const notFound: RequestHandler = (_request, _response, next) => next(new NotFoundError());

export const errorHandler: ErrorRequestHandler = (error: unknown, request, response, next) => {
  const normalized = normalizeError(error);
  if (!normalized.operational || normalized.status >= 500 || response.headersSent) {
    try {
      logger.error("API operation failed", {
        requestId: request.requestId,
        code: normalized.operational && normalized.status === 503 ? "SERVICE_UNAVAILABLE" : "INTERNAL_ERROR",
        category: diagnosticCategory(error),
      });
    } catch {
      process.stderr.write("API diagnostic logging failed\n");
    }
  }
  if (response.headersSent) {
    // Express must terminate the response. Forward only the sanitized error.
    next(normalized instanceof InternalServerError ? normalized : new InternalServerError());
    return;
  }
  sendError(response, normalized, request.requestId);
};
