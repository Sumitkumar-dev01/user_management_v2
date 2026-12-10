import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { Redis } from "ioredis";
import { env } from "../config/env.js";

const timeoutMs = 2000;

async function checkMySql() {
  const url = new URL(env.DATABASE_URL ?? "");
  const adapter = new PrismaMariaDb({
    host: url.hostname.replace(/^\[|\]$/g, ""),
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
    ssl: url.searchParams.get("sslaccept") === "strict" || url.searchParams.get("ssl") === "true",
    connectTimeout: timeoutMs,
    acquireTimeout: timeoutMs,
    socketTimeout: timeoutMs,
    connectionLimit: 1,
  });
  const database = await adapter.connect();
  try {
    await database.queryRaw({ sql: "SELECT 1", args: [], argTypes: [] });
  } finally {
    await database.dispose();
  }
}

async function checkRedis() {
  const redis = new Redis(env.REDIS_URL ?? "redis://localhost:6379", {
    lazyConnect: true,
    connectTimeout: timeoutMs,
    commandTimeout: timeoutMs,
    enableReadyCheck: false,
    retryStrategy: () => null,
  });

  try {
    await redis.ping();
  } finally {
    redis.disconnect();
  }
}

export async function isReady() {
  const checks = await Promise.allSettled([checkMySql(), checkRedis()]);
  return checks.every((check) => check.status === "fulfilled");
}
