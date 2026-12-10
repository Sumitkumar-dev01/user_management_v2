import "dotenv/config";
import { z } from "zod";

export const env = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().optional(),
  REDIS_URL: z.string().optional(),
  FRONTEND_ORIGIN: z.url({ protocol: /^https?$/ }).default("http://localhost:5173"),
}).parse(process.env);
