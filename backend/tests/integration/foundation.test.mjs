import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import express from "express";
import request from "supertest";
import { z } from "zod";

process.env.DATABASE_URL = "mysql://test@127.0.0.1:1/test";
process.env.FRONTEND_ORIGIN = "http://localhost:5173,https://ui.example.invalid";
const { createApp } = await import("../../dist/app.js");
const { logger } = await import("../../dist/config/logger.js");
const { Prisma } = await import("../../dist/generated/prisma/client.js");
const { errorHandler, requestContext, validateRequest } = await import("../../dist/middlewares/index.js");
const { sendSuccess } = await import("../../dist/utils/index.js");
logger.silent = true;

function expectFailure(response, status, code) {
  expect(response.status).toBe(status);
  expect(response.body).toMatchObject({
    success: false,
    message: expect.any(String),
    error: { code },
    requestId: response.headers["x-request-id"],
  });
  expect(response.body.requestId).toMatch(/^[0-9a-f-]{36}$/);
}

describe("application foundation", () => {
  const readiness = jest.fn();
  const app = createApp(readiness);

  beforeEach(() => readiness.mockReset());

  test("liveness returns a unique request ID and does not call dependencies", async () => {
    const first = await request(app).get("/api/v1/health/live").expect(200);
    const second = await request(app).get("/api/v1/health/live").expect(200);
    expect(first.body).toEqual({ success: true, message: "API is live", data: { status: "live" } });
    expect(first.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(second.headers["x-request-id"]).not.toBe(first.headers["x-request-id"]);
    expect(first.headers["x-powered-by"]).toBeUndefined();
    expect(first.headers["x-content-type-options"]).toBe("nosniff");
    expect(readiness).not.toHaveBeenCalled();
  });

  test("readiness reports mock success and failure", async () => {
    readiness.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const ready = await request(app).get("/api/v1/health/ready").expect(200);
    expect(ready.body.data).toEqual({ status: "ready" });
    expectFailure(await request(app).get("/api/v1/health/ready"), 503, "SERVICE_UNAVAILABLE");
  });

  test("unexpected async errors are sanitized", async () => {
    readiness.mockRejectedValueOnce(new Error("private infrastructure detail"));
    const response = await request(app).get("/api/v1/health/ready");
    expectFailure(response, 500, "INTERNAL_ERROR");
    expect(response.text).not.toContain("private infrastructure detail");
  });

  test("unknown and planned routes return the standard 404", async () => {
    expectFailure(await request(app).post("/api/v1/non-existent-route"), 404, "NOT_FOUND");
  });

  test("malformed JSON and oversized bodies are handled centrally", async () => {
    const malformed = await request(app).post("/api/v1/missing").type("json").send('{"x":');
    expectFailure(malformed, 400, "BAD_REQUEST");
    const large = await request(app).post("/api/v1/missing").send({ input: "a".repeat(33 * 1024) });
    expectFailure(large, 413, "PAYLOAD_TOO_LARGE");
  });

  test("CORS uses the configured allowlist with credentials", async () => {
    const allowed = await request(app).options("/api/v1/health/live")
      .set("Origin", "https://ui.example.invalid").set("Access-Control-Request-Method", "GET").expect(204);
    expect(allowed.headers["access-control-allow-origin"]).toBe("https://ui.example.invalid");
    expect(allowed.headers["access-control-allow-credentials"]).toBe("true");
    const denied = await request(app).get("/api/v1/health/live").set("Origin", "https://other.example.invalid");
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });

  test("Swagger UI and spec expose only live routes", async () => {
    const ui = await request(app).get("/api-docs/").expect(200);
    expect(ui.text).toContain("Swagger UI");
    expect(ui.headers["content-security-policy"]).toContain("script-src 'self'");
    await request(app).get("/api-docs/swagger-ui-init.js").expect(200);
    const spec = await request(app).get("/api-docs/openapi.json").expect(200);
    expect(Object.keys(spec.body.paths)).toEqual(["/auth/register", "/auth/login", "/auth/logout", "/health/live", "/health/ready"]);
    expect(spec.body.components.securitySchemes.cookieAuth.in).toBe("cookie");
  });
});

describe("reusable middleware", () => {
  const app = express();
  app.use(requestContext, express.json());
  app.post("/sample/:id", validateRequest({
    body: z.strictObject({ name: z.string().trim().min(1) }),
    params: z.object({ id: z.coerce.number().int().positive() }),
    query: z.object({ limit: z.coerce.number().int().positive() }),
  }), (_request, response) => sendSuccess(response, "Validated", response.locals.validated));
  app.get("/empty", (_request, response) => sendSuccess(response, "Empty", {}, 204));
  app.get("/conflict", () => {
    throw new Prisma.PrismaClientKnownRequestError("private database detail", {
      code: "P2002", clientVersion: "7.0.1",
    });
  });
  app.use(errorHandler);

  test("validation transforms body, route params and Express 5 query data", async () => {
    const response = await request(app).post("/sample/42?limit=3").send({ name: " Example " }).expect(200);
    expect(response.body.data).toEqual({ body: { name: "Example" }, params: { id: 42 }, query: { limit: 3 } });
  });

  test("validation errors identify each input location without including input values", async () => {
    const response = await request(app).post("/sample/0?limit=-1").send({ extra: "private input" });
    expectFailure(response, 400, "VALIDATION_ERROR");
    expect([...new Set(response.body.error.details.map((detail) => detail.location))])
      .toEqual(["body", "params", "query"]);
    expect(response.text).not.toContain("private input");
  });

  test("Prisma errors are mapped and sanitized", async () => {
    const response = await request(app).get("/conflict");
    expectFailure(response, 409, "CONFLICT");
    expect(response.text).not.toContain("private database detail");
  });

  test("204 has no response body", async () => {
    const response = await request(app).get("/empty").expect(204);
    expect(response.text).toBe("");
  });
});
