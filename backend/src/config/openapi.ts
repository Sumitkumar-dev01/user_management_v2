const requestIdHeader = {
  description: "Unique identifier generated for this request.",
  schema: { type: "string", format: "uuid" },
};

function healthResponse(status: "live" | "ready", description: string) {
  return {
    description,
    headers: { "X-Request-ID": requestIdHeader },
    content: {
      "application/json": { schema: {
        allOf: [
          { $ref: "#/components/schemas/Success" },
          { properties: { data: {
            type: "object", required: ["status"], properties: { status: { const: status } },
          } } },
        ],
      } },
    },
  };
}

export const openapi = {
  openapi: "3.1.0",
  info: {
    title: "UMS 2.0 API",
    version: "1.0.0",
    description: "Phase 1 implements the health endpoints below. Authentication, account management, RBAC, invitations, audit and dashboard operations are planned in the UMS 2.0 API design.",
  },
  servers: [{ url: "/api/v1", description: "UMS API on this server" }],
  tags: [{ name: "Health" }],
  paths: {
    "/health/live": {
      get: {
        tags: ["Health"], operationId: "getLiveness", summary: "Check API liveness",
        responses: { "200": healthResponse("live", "API is live") },
      },
    },
    "/health/ready": {
      get: {
        tags: ["Health"], operationId: "getReadiness", summary: "Check infrastructure readiness",
        description: "Checks MySQL and checks Redis when REDIS_URL is configured.",
        responses: {
          "200": healthResponse("ready", "API is ready"),
          "503": { $ref: "#/components/responses/ServiceUnavailable" },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      cookieAuth: {
        type: "apiKey", in: "cookie", name: "accessToken",
        description: "Planned HttpOnly access cookie for protected operations in a later phase.",
      },
    },
    schemas: {
      Success: {
        type: "object", required: ["success", "message", "data"],
        properties: { success: { const: true }, message: { type: "string" }, data: {} },
      },
      Failure: {
        type: "object", required: ["success", "message", "error", "requestId"],
        properties: {
          success: { const: false }, message: { type: "string" },
          error: {
            type: "object", required: ["code"],
            properties: {
              code: { type: "string" },
              details: { type: ["array", "null"], items: {
                type: "object", required: ["location", "path", "code"],
                properties: { location: { type: "string" }, path: { type: "string" }, code: { type: "string" } },
              } },
            },
          },
          requestId: { type: "string", format: "uuid" },
        },
      },
    },
    responses: {
      ServiceUnavailable: {
        description: "A configured dependency is unavailable.",
        headers: { "X-Request-ID": requestIdHeader },
        content: { "application/json": { schema: { $ref: "#/components/schemas/Failure" } } },
      },
    },
  },
};
