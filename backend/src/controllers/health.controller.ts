import type { RequestHandler } from "express";
import { ServiceUnavailableError } from "../errors/index.js";
import { sendSuccess } from "../utils/index.js";

export function createHealthController(checkReadiness: () => Promise<boolean>) {
  const getLiveness: RequestHandler = (_request, response) => {
    sendSuccess(response, "API is live", { status: "live" });
  };

  const getReadiness: RequestHandler = async (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    if (!await checkReadiness()) throw new ServiceUnavailableError();
    sendSuccess(response, "API is ready", { status: "ready" });
  };

  return { getLiveness, getReadiness };
}
