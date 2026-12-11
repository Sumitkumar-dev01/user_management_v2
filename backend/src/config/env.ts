import "dotenv/config";
import { z } from "zod";

const origin = z.url({ protocol: /^https?$/ }).refine((value) => {
  try {
    const url = new URL(value);
    return !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash;
  } catch {
    return false;
  }
}).transform((value) => new URL(value).origin);

const signingSecret = z.string().regex(/^[0-9a-f]{64}$/i).transform((value) => value.toLowerCase());
const integer = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

const config = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  JWT_ACCESS_SECRET: signingSecret,
  CSRF_SIGNING_SECRET: signingSecret,
  JWT_ISSUER: z.string().trim().min(1).max(128).default("ums-api"),
  JWT_AUDIENCE: z.string().trim().min(1).max(128).default("ums-browser"),
  AUTH_SESSION_SECONDS: integer(60, 2592000).default(1800),
  CSRF_SECONDS: integer(1, 900).default(900),
  BCRYPT_COST: integer(10, 14).default(12),
  AUTH_LOGIN_IP_LIMIT: integer(1, 500).default(25),
  AUTH_RATE_CAPACITY: integer(10, 100000).default(10000),
  AUTH_RATE_SWEEP_SECONDS: integer(1, 300).default(30),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.url({ protocol: /^mysql$/ }).refine((value) => {
    try {
      const url = new URL(value);
      const database = decodeURIComponent(url.pathname.slice(1));
      decodeURIComponent(url.password);
      return Boolean(url.hostname && decodeURIComponent(url.username) &&
        database && !database.includes("/") && !url.hash && url.port !== "0");
    } catch {
      return false;
    }
  }),
  REDIS_URL: z.preprocess((value) => value === "" ? undefined : value,
    z.url({ protocol: /^rediss?$/ }).optional()),
  FRONTEND_ORIGIN: z.string().default("http://localhost:5173").transform((value) =>
    value.split(",").map((entry) => entry.trim())).pipe(z.array(origin).min(1)),
  LOG_LEVEL: z.enum(["error", "warn", "info", "debug"]).default("info"),
  LOG_FORMAT: z.enum(["pretty", "json"]).optional(),
  LOG_MAX_SIZE_MB: z.coerce.number().int().min(1).max(1024).default(20),
  LOG_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(14),
}).superRefine((settings, context) => {
  if (settings.JWT_ACCESS_SECRET === settings.CSRF_SIGNING_SECRET) {
    context.addIssue({ code: "custom", path: ["CSRF_SIGNING_SECRET"], message: "Use an independent secret" });
  }
  if (settings.NODE_ENV === "production" && settings.FRONTEND_ORIGIN.some((origin) => !origin.startsWith("https://"))) {
    context.addIssue({ code: "custom", path: ["FRONTEND_ORIGIN"], message: "Production origins require HTTPS" });
  }
  if (settings.CSRF_SECONDS > settings.AUTH_SESSION_SECONDS) {
    context.addIssue({ code: "custom", path: ["CSRF_SECONDS"], message: "Exceeds session lifetime" });
  }
}).safeParse(process.env);

if (!config.success) {
  const fields = [...new Set(config.error.issues.map((issue) => issue.path[0]))];
  throw new Error(`Invalid environment configuration: ${fields.join(", ")}`);
}

export const env = config.data;
