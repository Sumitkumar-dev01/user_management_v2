import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../generated/prisma/client.js";
import { env } from "./env.js";

const timeoutMs = 2000;
const url = new URL(env.DATABASE_URL);

export const prisma = new PrismaClient({
  adapter: new PrismaMariaDb({
    host: url.hostname.replace(/^\[|\]$/g, ""),
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
    ssl: url.searchParams.get("sslaccept") === "strict" || url.searchParams.get("ssl") === "true",
    connectTimeout: timeoutMs,
    acquireTimeout: timeoutMs,
    socketTimeout: timeoutMs,
    connectionLimit: 5,
    minimumIdle: 1,
  }),
});

export async function checkDatabase() {
  await prisma.$queryRaw`SELECT 1`;
}
