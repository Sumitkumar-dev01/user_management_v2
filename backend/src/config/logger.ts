import winston from "winston";
import DailyRotateFile from "winston-daily-rotate-file";
import { env } from "./env.js";

const sensitiveKey = /password|secret|token|cookie|authorization|database.?url|connection.?string|credential|headers|body|^(?:stack|cause)$/i;
const redactText = (value: string) => value
  .replace(/\b(?:mysql|mariadb|rediss?):\/\/[^\s"'<>]+/gi, "[REDACTED]")
  .replace(/\b(?:Bearer|Basic)\s+[^\s,;]+/gi, "[REDACTED]");

function redact(value: unknown): unknown {
  if (typeof value === "string") return redactText(value);
  if (value instanceof Error) return { type: "Error" };
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) =>
      [key, sensitiveKey.test(key) ? "[REDACTED]" : redact(entry)]));
  }
  return value;
}

const sanitize = winston.format((entry) => {
  for (const key of Object.keys(entry)) {
    entry[key] = sensitiveKey.test(key) ? "[REDACTED]" : redact(entry[key]);
  }
  return entry;
});

const format = winston.format;
const consoleFormat = (env.LOG_FORMAT ?? (env.NODE_ENV === "development" ? "pretty" : "json")) === "pretty"
  ? format.printf(({ timestamp, level, message, ...metadata }) => {
      const context = Object.keys(metadata).length ? ` ${JSON.stringify(metadata)}` : "";
      return `${timestamp} ${level}: ${message}${context}`;
    })
  : format.json();
const rotation = {
  dirname: "logs",
  datePattern: "YYYY-MM-DD",
  maxSize: `${env.LOG_MAX_SIZE_MB}m`,
  maxFiles: `${env.LOG_RETENTION_DAYS}d`,
  format: format.json(),
};

const transports: winston.transport[] = [
  new winston.transports.Console({ format: consoleFormat }),
];

if (env.NODE_ENV !== "test") {
  transports.push(
    new DailyRotateFile({ ...rotation, filename: "application-%DATE%.log" }),
    new DailyRotateFile({ ...rotation, filename: "error-%DATE%.log", level: "error" }),
  );
}

export const logger = winston.createLogger({
  level: env.LOG_LEVEL,
  format: format.combine(sanitize(), format.timestamp()),
  transports,
});

logger.on("error", () => process.stderr.write("Winston transport failed\n"));
