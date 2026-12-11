import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import { composeAuthentication } from "./config/authentication.js";
import { env } from "./config/env.js";
import { openapi } from "./config/openapi.js";
import { errorHandler, notFound, requestContext } from "./middlewares/index.js";
import { createHealthRouter } from "./routes/index.js";
import { createHealthController } from "./controllers/health.controller.js";
import { isReady } from "./services/index.js";

export function createApp(checkReadiness?: () => Promise<boolean>, authRouter = composeAuthentication()) {
  const app = express();
  app.disable("x-powered-by");
  app.use(requestContext);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: env.NODE_ENV === "production" ? {} : { upgradeInsecureRequests: null },
    },
  }));
  app.use(cors({
    origin: env.FRONTEND_ORIGIN,
    credentials: true,
    exposedHeaders: ["X-Request-ID"],
  }));
  app.use(express.json({ limit: "32kb" }));
  app.use(cookieParser());

  app.get("/api-docs/openapi.json", (_request, response) => response.json(openapi));
  app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(openapi, {
    swaggerOptions: {
      validatorUrl: null,
      supportedSubmitMethods: env.NODE_ENV === "development" ? ["get", "post", "put", "patch", "delete"] : ["get"],
      tryItOutEnabled: false,
    },
  }));
  app.use("/api/v1/health", createHealthRouter(createHealthController(checkReadiness ?? isReady)));
  app.use("/api/v1/auth", authRouter);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}

export const app = createApp();
