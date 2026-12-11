import type { PrismaClient } from "../generated/prisma/client.js";
import { RbacCatalogRepository } from "../repositories/index.js";
import { initializeRbac } from "../services/rbac-initialization.service.js";

export async function runRbacSeed(prisma: Pick<PrismaClient, "$transaction">) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction((tx) => initializeRbac(new RbacCatalogRepository(tx)), {
        isolationLevel: "Serializable",
        timeout: 15000,
      });
    } catch (error) {
      const retryable = error && typeof error === "object" && "code" in error &&
        (error.code === "P2034" || error.code === "P2002");
      if (!retryable || attempt === 3) throw error;
    }
  }
}
