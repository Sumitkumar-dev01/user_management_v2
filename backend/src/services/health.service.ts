import { Redis } from "ioredis";
import { checkDatabase } from "../config/database.js";
import { env } from "../config/env.js";

async function checkRedis(url: string) {
  const redis = new Redis(url, {
    lazyConnect: true,
    connectTimeout: 2000,
    commandTimeout: 2000,
    enableReadyCheck: false,
    retryStrategy: () => null,
  });

  try {
    await redis.connect();
    await redis.ping();
  } finally {
    redis.disconnect();
  }
}

export async function isReady() {
  const checks = [checkDatabase()];
  if (env.REDIS_URL) checks.push(checkRedis(env.REDIS_URL));
  return (await Promise.allSettled(checks)).every((check) => check.status === "fulfilled");
}
