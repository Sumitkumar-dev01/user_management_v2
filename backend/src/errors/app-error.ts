export type ValidationDetails = { location: string; path: string; code: string }[];

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly operational = true,
    public readonly details?: ValidationDetails,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class BadRequestError extends AppError {
  constructor(message = "Invalid request") { super(400, "BAD_REQUEST", message); }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication required") { super(401, "UNAUTHENTICATED", message); }
}

export class ForbiddenError extends AppError {
  constructor(message = "Access denied") { super(403, "FORBIDDEN", message); }
}

export class NotFoundError extends AppError {
  constructor(message = "Route not found") { super(404, "NOT_FOUND", message); }
}

export class ConflictError extends AppError {
  constructor(message = "Operation conflicts with existing data") { super(409, "CONFLICT", message); }
}

export class ValidationError extends AppError {
  constructor(details: ValidationDetails) {
    super(400, "VALIDATION_ERROR", "Request validation failed", true, details);
  }
}

export class TooManyRequestsError extends AppError {
  constructor(message = "Too many requests") { super(429, "RATE_LIMITED", message); }
}

export class InternalServerError extends AppError {
  constructor() { super(500, "INTERNAL_ERROR", "Unexpected API error", false); }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = "One or more dependencies are unavailable") {
    super(503, "SERVICE_UNAVAILABLE", message);
  }
}
