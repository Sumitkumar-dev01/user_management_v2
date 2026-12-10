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

const config = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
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
}).safeParse(process.env);

if (!config.success) {
  const fields = [...new Set(config.error.issues.map((issue) => issue.path[0]))];
  throw new Error(`Invalid environment configuration: ${fields.join(", ")}`);
}

export const env = config.data;
