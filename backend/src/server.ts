import { app } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";

const server = app.listen(env.PORT, "localhost", () => {
  logger.info("API listening", { port: env.PORT });
});

function shutdown() {
  server.close((error) => {
    if (error) {
      logger.error("API shutdown failed", { message: error.message });
      process.exitCode = 1;
    }
  });
  setTimeout(() => server.closeAllConnections(), 5000).unref();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
