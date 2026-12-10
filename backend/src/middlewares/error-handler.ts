import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { logger } from "../config/logger.js";
import {
  AppError, BadRequestError, ConflictError, InternalServerError,
  NotFoundError, ServiceUnavailableError, ValidationError,
} from "../errors/index.js";
import { Prisma } from "../generated/prisma/client.js";
import { sendError } from "../utils/index.js";

const databaseUnavailable = new Set(["P1000", "P1001", "P1002", "P1008", "P1017", "P2024", "P2037"]);

function normalizeError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof ZodError) {
    return new ValidationError(error.issues.map((issue) => ({
      location: "request", path: issue.path.map(String).join("."), code: issue.code,
    })));
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (["P2002", "P2003", "P2034"].includes(error.code)) return new ConflictError();
    if (error.code === "P2025") return new NotFoundError("Record not found");
    if (databaseUnavailable.has(error.code)) return new ServiceUnavailableError();
  }
  if (error instanceof Prisma.PrismaClientInitializationError) return new ServiceUnavailableError();
  if (error instanceof Error && "type" in error) {
    if (error.type === "entity.parse.failed") return new BadRequestError("Malformed JSON request body");
    if (error.type === "entity.too.large") return new AppError(413, "PAYLOAD_TOO_LARGE", "Request body is too large");
    if (error.type === "charset.unsupported" || error.type === "encoding.unsupported") {
      return new AppError(415, "UNSUPPORTED_MEDIA_TYPE", "Unsupported request body encoding");
    }
    if (error.type === "request.aborted" || error.type === "request.size.invalid") return new BadRequestError();
  }
  return new InternalServerError();
}

export const notFound: RequestHandler = (_request, _response, next) => next(new NotFoundError());

export const errorHandler: ErrorRequestHandler = (error: unknown, request, response, next) => {
  const normalized = normalizeError(error);
  if (!normalized.operational || response.headersSent) {
    logger.error("Unhandled API error", { requestId: request.requestId, code: normalized.code });
  }
  if (response.headersSent) {
    // Express must terminate the response. Forward only the sanitized error.
    next(normalized instanceof InternalServerError ? normalized : new InternalServerError());
    return;
  }
  sendError(response, normalized, request.requestId);
};
