import { once } from "node:events";
import { createServer } from "node:http";

async function start() {
  const [{ app }, { checkDatabase, prisma }, { env }, { logger }] = await Promise.all([
    import("./app.js"),
    import("./config/database.js"),
    import("./config/env.js"),
    import("./config/logger.js"),
  ]);
  const server = createServer(app);
  const startup = checkDatabase();
  let stopping = false;

  async function shutdown(reason: string, exitCode: number) {
    if (!stopping || exitCode) process.exitCode = exitCode;
    if (stopping) return;
    stopping = true;
    logger.info("API shutting down", { reason });
    const drainDeadline = setTimeout(() => server.closeAllConnections(), 4000);
    const deadline = setTimeout(() => {
      server.closeAllConnections();
      process.stderr.write("API shutdown deadline exceeded\n");
      process.exit(1);
    }, 5000);

    try {
      if (server.listening) {
        await new Promise<void>((resolve, reject) => server.close((error) => {
          if (error) reject(error);
          else resolve();
        }));
      }
    } catch {
      logger.error("HTTP shutdown failed");
      process.exitCode = 1;
    }

    try {
      await startup.catch(() => undefined);
      await prisma.$disconnect();
    } catch {
      logger.error("Database shutdown failed");
      process.exitCode = 1;
    }
    logger.info("API shutdown complete");
    try {
      const flushed = once(logger, "finish");
      logger.end();
      await flushed;
    } catch {
      process.stderr.write("Logger shutdown failed\n");
      process.exitCode = 1;
    } finally {
      clearTimeout(drainDeadline);
      clearTimeout(deadline);
    }
  }

  process.on("SIGINT", () => void shutdown("SIGINT", 0));
  process.on("SIGTERM", () => void shutdown("SIGTERM", 0));
  process.on("uncaughtException", () => void shutdown("uncaughtException", 1));
  process.on("unhandledRejection", () => void shutdown("unhandledRejection", 1));

  try {
    await startup;
    if (stopping) return;
    const listening = once(server, "listening");
    server.listen(env.PORT, "localhost");
    await listening;
    logger.info("API listening", { port: env.PORT });
  } catch {
    logger.error("API startup failed. Check MySQL connectivity and whether the port is available.");
    await shutdown("startup failure", 1);
  }
}

start().catch((error: unknown) => {
  const message = error instanceof Error && /^Invalid environment configuration: [A-Z_, ]+$/.test(error.message)
    ? error.message
    : "API initialization failed";
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
