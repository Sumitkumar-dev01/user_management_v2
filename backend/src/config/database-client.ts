import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../generated/prisma/client.js";

const timeoutMs = 2000;

export function databaseClientOptions(databaseUrl: string) {
  const url = new URL(databaseUrl);
  const query = url.searchParams;
  const sslAccept = query.get("sslaccept");
  const ssl = query.get("ssl");
  if (query.has("sslcert") || query.has("sslidentity") || query.has("sslpassword") ||
      query.getAll("sslaccept").length > 1 || query.getAll("ssl").length > 1 ||
      (sslAccept !== null && sslAccept !== "strict") ||
      (ssl !== null && ssl !== "true" && ssl !== "false") || (sslAccept === "strict" && ssl === "false")) {
    throw new Error("Unsupported runtime MySQL TLS configuration.");
  }

  const seconds = query.get("connect_timeout");
  const connectTimeout = seconds === null ? timeoutMs : Number(seconds) * 1000;
  if (query.getAll("connect_timeout").length > 1 ||
      (seconds !== null && !/^[1-9]\d*$/.test(seconds)) ||
      !Number.isSafeInteger(connectTimeout) || connectTimeout > 2_147_483_647) {
    throw new Error("Invalid runtime MySQL connect timeout.");
  }

  return {
    host: url.hostname.replace(/^\[|\]$/g, ""),
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
    ssl: sslAccept === "strict" || ssl === "true",
    connectTimeout,
    acquireTimeout: timeoutMs,
    socketTimeout: timeoutMs,
    connectionLimit: 5,
    minimumIdle: 1,
  };
}

export function createDatabaseClient(databaseUrl: string) {
  return new PrismaClient({ adapter: new PrismaMariaDb(databaseClientOptions(databaseUrl)) });
}
