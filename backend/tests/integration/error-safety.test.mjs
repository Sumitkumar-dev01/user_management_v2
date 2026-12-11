import { expect, jest, test } from "@jest/globals";
import express from "express";
import request from "supertest";
import { z } from "zod";

process.env.DATABASE_URL = "mysql://test@127.0.0.1:1/test";
const { createApp } = await import("../../dist/app.js");
const { logger } = await import("../../dist/config/logger.js");
const { AppError, ConflictError } = await import("../../dist/errors/index.js");
const { Prisma } = await import("../../dist/generated/prisma/client.js");
const { errorHandler, requestContext, validateRequest } = await import("../../dist/middlewares/index.js");
logger.silent = true;

const privateMarker = "synthetic-private-diagnostic";
function fixture() {
  const app = express();
  app.use(requestContext, express.json());
  app.get("/nonoperational", () => {
    throw Object.assign(new AppError(403, "FORBIDDEN", privateMarker, false), {
      cause: new Error(privateMarker),
    });
  });
  app.get("/unexpected", () => { throw new TypeError(privateMarker); });
  app.get("/conflict", () => { throw new ConflictError(privateMarker); });
  app.get("/pool", () => {
    throw new Prisma.PrismaClientKnownRequestError(privateMarker, {
      code: "P2010", clientVersion: "7.0.1", meta: { driverAdapterError: { cause: {
        kind: "mysql", originalCode: "45028", originalMessage: privateMarker,
      } } },
    });
  });
  app.get("/raw", () => {
    throw new Prisma.PrismaClientKnownRequestError(privateMarker, {
      code: "P2010", clientVersion: "7.0.1", meta: { code: "1064", message: privateMarker },
    });
  });
  app.post("/record", validateRequest({ body: z.record(z.string(), z.number()) }),
    (_request, response) => response.sendStatus(204));
  app.use(errorHandler);
  return app;
}

test("unknown and non-operational errors use fixed responses and controlled correlated diagnostics", async () => {
  const events = jest.spyOn(logger, "error");
  try {
    const app = fixture();
    for (const [path, category] of [["/nonoperational", "application_error"], ["/unexpected", "runtime_type"]]) {
      const response = await request(app).get(path).expect(500);
      expect(response.body).toEqual({
        success: false, message: "Unexpected API error", error: { code: "INTERNAL_ERROR", details: null },
        requestId: response.headers["x-request-id"],
      });
      expect(response.text).not.toContain(privateMarker);
      expect(events).toHaveBeenLastCalledWith("API operation failed", {
        requestId: response.body.requestId, code: "INTERNAL_ERROR", category,
      });
    }
    expect(JSON.stringify(events.mock.calls)).not.toContain(privateMarker);
  } finally {
    events.mockRestore();
  }
});

test("operational errors expose only their approved public messages", async () => {
  const response = await request(fixture()).get("/conflict").expect(409);
  expect(response.body.message).toBe("Operation conflicts with existing data");
  expect(response.body.error.code).toBe("CONFLICT");
  expect(response.text).not.toContain(privateMarker);
});

test("structured MariaDB pool acquisition failure maps to 503 and another P2010 maps to 500", async () => {
  const app = fixture();
  const pool = await request(app).get("/pool").expect(503);
  const raw = await request(app).get("/raw").expect(500);
  expect(pool.body.error.code).toBe("SERVICE_UNAVAILABLE");
  expect(raw.body.error.code).toBe("INTERNAL_ERROR");
  expect(pool.text + raw.text).not.toContain(privateMarker);
});

test("validation omits input-derived record keys while preserving location and issue code", async () => {
  const response = await request(fixture()).post("/record").send({ [privateMarker]: "invalid" }).expect(400);
  expect(response.body.error.details).toEqual([{ location: "body", path: "", code: "invalid_type" }]);
  expect(response.text).not.toContain(privateMarker);
});

test("Winston redacts nested credentials and ignores Error messages and names", () => {
  const error = new Error(privateMarker);
  error.name = privateMarker;
  const input = {
    level: "error", message: "Safe diagnostic",
    nested: { password: privateMarker, cookie: privateMarker, error },
  };
  const event = logger.format.transform(input, logger.format.options);
  expect(event.nested).toEqual({ password: "[REDACTED]", cookie: "[REDACTED]", error: { type: "Error" } });
  expect(JSON.stringify(event)).not.toContain(privateMarker);
});

test("diagnostic logger failures preserve a generic response", async () => {
  const log = jest.spyOn(logger, "error").mockImplementation(() => { throw new Error(privateMarker); });
  const stderr = jest.spyOn(process.stderr, "write").mockImplementation(() => true);
  try {
    const response = await request(fixture()).get("/unexpected").expect(500);
    expect(response.body.message).toBe("Unexpected API error");
    expect(stderr).toHaveBeenCalledWith("API diagnostic logging failed\n");
    expect(JSON.stringify(stderr.mock.calls)).not.toContain(privateMarker);
  } finally {
    stderr.mockRestore();
    log.mockRestore();
  }
});

test("composed health controller retains the readiness cache contract", async () => {
  const app = createApp(jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false));
  await request(app).get("/api/v1/health/ready").expect("Cache-Control", "no-store").expect(200);
  await request(app).get("/api/v1/health/ready").expect("Cache-Control", "no-store").expect(503);
});
