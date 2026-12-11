import { prisma } from "../src/config/database.js";
import { ConflictError } from "../src/errors/index.js";
import { runRbacSeed } from "../src/config/rbac-seed.js";

try {
  const result = await runRbacSeed(prisma);
  if (result.status === "created") {
    console.log("Built-in roles, permissions, and default mappings initialized.");
  } else {
    console.log("RBAC catalog is initialized. Existing mappings were preserved.");
    for (const { role, permission } of result.editableDifferences) {
      console.log(`Default mapping absent: ${role} / ${permission}`);
    }
  }
} catch (error) {
  console.error(error instanceof ConflictError ? error.message : "RBAC initialization failed.");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
