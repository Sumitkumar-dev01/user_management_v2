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

const json = (schema: object) => ({ "application/json": { schema } });
const originRequirement = "Requires an exact trusted Origin. Browsers send it automatically on these POST requests. Non-browser clients must supply it.";
function authResponses(code: "200" | "201", data: object, errors: Record<string, string>) {
  const success = {
    description: "Successful operation",
    headers: { "X-Request-ID": requestIdHeader, "Cache-Control": { schema: { const: "no-store" } } },
    content: json({ allOf: [{ $ref: "#/components/schemas/Success" }, { properties: { data } }] }),
  };
  return {
    [code]: success,
    ...Object.fromEntries(Object.entries({ ...errors, "500": "Unexpected error", "503": "Dependency unavailable" })
      .map(([status, description]) => [status, {
        description, headers: {
          "X-Request-ID": requestIdHeader,
          ...(status === "429" ? { "Retry-After": { schema: { type: "integer" } } } : {}),
        },
        content: json({ $ref: "#/components/schemas/Failure" }),
      }])),
  };
}
const email = { type: "string", format: "email", maxLength: 255 };
const password = { type: "string", format: "password", writeOnly: true, description: "Maximum 72 UTF-8 bytes." };
const account = {
  type: "object",
  required: ["id", "name", "email", "accountStatus", "approvalStatus"],
  properties: {
    id: { type: "integer" }, name: { type: "string" }, email,
    accountStatus: { type: "string" }, approvalStatus: { type: "string" },
  },
};
function authBody(properties: Record<string, object>) {
  return { required: true, content: json({
    type: "object", additionalProperties: false, required: Object.keys(properties), properties,
  }) };
}

export const openapi = {
  openapi: "3.1.0",
  info: {
    title: "UMS 2.0 API",
    version: "1.0.0",
    description: "Health and core authentication are implemented. Refresh, account management, RBAC, invitations, audit and dashboard operations are planned.",
  },
  servers: [{ url: "/api/v1", description: "UMS API on this server" }],
  tags: [{ name: "Health" }, { name: "Authentication" }],
  paths: {
    "/auth/register": { post: {
      tags: ["Authentication"], operationId: "register",
      description: originRequirement,
      requestBody: authBody({ name: { type: "string", maxLength: 100 }, email,
        password: { ...password, minLength: 12 }, confirmPassword: { ...password, minLength: 12 } }),
      responses: authResponses("201", account, { "400": "Invalid registration", "403": "Origin denied",
        "409": "Email unavailable", "429": "Rate limit exceeded" }),
    } },
    "/auth/login": { post: {
      tags: ["Authentication"], operationId: "login",
      description: `${originRequirement} Issues the HttpOnly access cookie. For Swagger logout, authorize csrfAuth using data.csrfCredential from this response. Leave cookieAuth blank. The browser manages the cookie.`,
      requestBody: authBody({ email, password }),
      responses: authResponses("200", { type: "object", required: ["user", "csrfCredential"], properties: {
        user: { allOf: [account, { required: ["role", "access"], properties: {
          role: { enum: ["SUPER_ADMIN", "ADMIN", "USER"] }, access: { enum: ["full", "restricted"] },
        } }] },
        csrfCredential: { type: "string" },
      } }, { "400": "Invalid input", "401": "Invalid credentials", "403": "Origin or eligibility denied", "429": "Rate limit exceeded" }),
    } },
    "/auth/logout": { post: {
      tags: ["Authentication"], operationId: "logout",
      security: [{ cookieAuth: [], csrfAuth: [] }],
      description: `${originRequirement} Sign in from this browser and authorize csrfAuth with the login response credential before executing. After success, remove the saved csrfAuth value from Swagger.`,
      responses: authResponses("200", { type: "object" }, {
        "401": "Missing, invalid, expired, or revoked session", "403": "Origin, eligibility, or CSRF denied",
      }),
    } },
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
      csrfAuth: { type: "apiKey", in: "header", name: "X-CSRF-Token" },
      cookieAuth: {
        type: "apiKey", in: "cookie", name: "accessToken",
        description: "HttpOnly access cookie issued by login.",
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
