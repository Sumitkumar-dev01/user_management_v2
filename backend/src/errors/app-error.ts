export type ValidationDetails = { location: string; path: string; code: string }[];

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly operational = true,
    public readonly details?: ValidationDetails,
    public readonly publicMessage = "Request failed",
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class BadRequestError extends AppError {
  constructor(message = "Invalid request") { super(400, "BAD_REQUEST", message, true, undefined, "Invalid request"); }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication required") { super(401, "UNAUTHENTICATED", message, true, undefined, "Authentication required"); }
}

export class ForbiddenError extends AppError {
  constructor(message = "Access denied") { super(403, "FORBIDDEN", message, true, undefined, "Access denied"); }
}

export class NotFoundError extends AppError {
  constructor(message = "Route not found") { super(404, "NOT_FOUND", message, true, undefined, "Route not found"); }
}

export class ConflictError extends AppError {
  constructor(message = "Operation conflicts with existing data") { super(409, "CONFLICT", message, true, undefined, "Operation conflicts with existing data"); }
}

export class ValidationError extends AppError {
  constructor(details: ValidationDetails) {
    super(400, "VALIDATION_ERROR", "Request validation failed", true, details, "Request validation failed");
  }
}

export class TooManyRequestsError extends AppError {
  constructor(message = "Too many requests") { super(429, "RATE_LIMITED", message, true, undefined, "Too many requests"); }
}

export class InternalServerError extends AppError {
  constructor() { super(500, "INTERNAL_ERROR", "Unexpected API error", false); }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = "One or more dependencies are unavailable") {
    super(503, "SERVICE_UNAVAILABLE", message, true, undefined, "One or more dependencies are unavailable");
  }
}
