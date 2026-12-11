import { createDatabaseClient } from "./database-client.js";
import { env } from "./env.js";

export const prisma = createDatabaseClient(env.DATABASE_URL);

export async function checkDatabase() {
  await prisma.$queryRaw`SELECT 1`;
}
