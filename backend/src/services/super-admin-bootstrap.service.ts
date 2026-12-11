import { hashPassword } from "../utils/index.js";
import { ROLES } from "../constants/index.js";
import type { BootstrapSuperAdminDto } from "../dto/index.js";
import { BadRequestError, ConflictError } from "../errors/index.js";
import type { RbacCatalogRepository, RoleRepository, UserRepository } from "../repositories/index.js";
import { bootstrapSuperAdminSchema } from "../validators/index.js";
import { inspectRbacCatalog } from "./rbac-initialization.service.js";

export interface BootstrapTransaction {
  roles: Pick<RoleRepository, "lockByName">;
  users: Pick<UserRepository, "findByEmail" | "existsForRole" | "createInitialSuperAdmin">;
  catalog: Pick<RbacCatalogRepository, "snapshot">;
}

type RunTransaction = <T>(operation: (repositories: BootstrapTransaction) => Promise<T>) => Promise<T>;

export async function bootstrapFirstSuperAdmin(
  input: BootstrapSuperAdminDto, verifiedEmail: string | undefined, transaction: RunTransaction, bcryptCost?: number,
) {
  const { name, email, password } = bootstrapSuperAdminSchema.parse(input);
  if (verifiedEmail?.trim().toLowerCase() !== email) {
    throw new BadRequestError("Attest to email ownership with BOOTSTRAP_VERIFIED_EMAIL.");
  }
  // Hash outside the transaction to avoid holding the role lock during bcrypt.
  const passwordHash = await hashPassword(password, bcryptCost);

  try {
    return await transaction(async ({ roles, users, catalog }) => {
      // Every bootstrap locks the same existing role row. Reads after the lock see prior commits.
      const role = await roles.lockByName(ROLES.SUPER_ADMIN);
      if (!role || role.name !== ROLES.SUPER_ADMIN || (await inspectRbacCatalog(catalog)).status !== "initialized") {
        throw new ConflictError("Initialize the RBAC catalog before bootstrapping a Super Admin.");
      }
      if (await users.findByEmail(email)) throw new ConflictError("An account already uses this email.");
      if (await users.existsForRole(role.id)) throw new ConflictError("A Super Admin already exists.");
      return users.createInitialSuperAdmin({
        name, email, roleId: role.id, passwordHash,
        accountStatus: "ACTIVE", approvalStatus: "NOT_REQUIRED", emailVerifiedAt: new Date(),
      });
    });
  } catch (error) {
    // The unique constraint also protects against a concurrent account writer outside this CLI.
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      throw new ConflictError("An account already uses this email.");
    }
    throw error;
  }
}
