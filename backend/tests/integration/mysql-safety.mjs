import { readFileSync } from "node:fs";
import dotenv from "dotenv";

export function target(url) {
  try {
    const parsed = new URL(url);
    const name = decodeURIComponent(parsed.pathname.slice(1));
    if (parsed.protocol === "mysql:" && parsed.hostname && name && !name.includes("/")) return name;
  } catch {
    // Report a fixed diagnostic without repeating the connection string.
  }
  throw new Error("Missing or invalid MySQL test or development target.");
}

export function configuredTestUrl() {
  if (process.env.NODE_ENV !== "test") throw new Error("MySQL tests require NODE_ENV=test.");
  const url = process.env.TEST_DATABASE_URL;
  const name = target(url);
  if (!/^[a-z][a-z0-9_]*_rbac_test$/.test(name) || process.env.TEST_DATABASE_CONFIRM !== name) {
    throw new Error("Confirm a dedicated database ending in _rbac_test.");
  }
  let fileUrl;
  try {
    fileUrl = dotenv.parse(readFileSync(new URL("../../.env", import.meta.url))).DATABASE_URL;
  } catch (error) {
    if (error.code !== "ENOENT") throw new Error("Development configuration could not be inspected.");
  }
  const developmentUrls = [process.env.DATABASE_URL, fileUrl].filter(Boolean);
  const productionUrl = process.env.PRODUCTION_DATABASE_URL;
  if (productionUrl && target(productionUrl).toLowerCase() === name) throw new Error("Production target is forbidden.");
  if (!developmentUrls.length || developmentUrls.some((candidate) => target(candidate).toLowerCase() === name)) {
    throw new Error("Test and development database names must be explicitly known and distinct.");
  }
  return url;
}

export async function sanitized(run) {
  try {
    return await run();
  } catch (error) {
    if (!error || (typeof error.code !== "string" && !error.clientVersion &&
      !error.name?.startsWith("Prisma"))) throw error;
    const code = /^P[0-9]{4}$/.test(error.code) ? error.code : "unknown";
    throw new Error("Isolated MySQL operation failed (" + code + ").");
  }
}

export async function requireEmptyTestDatabase(db, url) {
  const [identity] = await db.$queryRaw`SELECT DATABASE() AS name`;
  if (identity.name !== target(url)) throw new Error("Selected database differs from the confirmed test target.");
  const dataModels = [
    db.role, db.permission, db.rolePermission, db.user, db.session, db.refreshToken,
    db.accountToken, db.auditLog, db.invitation, db.userApproval,
  ];
  if ((await Promise.all(dataModels.map((model) => model.count()))).some(Boolean)) {
    throw new Error("The dedicated migrated test database must contain no application records.");
  }
}
