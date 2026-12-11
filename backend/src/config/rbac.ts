import type { Prisma } from "../generated/prisma/client.js";
import { createAuthorizationMiddleware } from "../middlewares/index.js";
import { PermissionRepository, RolePermissionRepository, RoleRepository, UserRepository } from "../repositories/index.js";
import { AuthorizationService, PermissionService } from "../services/index.js";
import { prisma } from "./database.js";

export function createRbacServices(db: Prisma.TransactionClient = prisma) {
  const roles = new RoleRepository(db);
  const permissions = new PermissionRepository(db);
  const rolePermissions = new RolePermissionRepository(db);
  const users = new UserRepository(db);
  const permissionService = new PermissionService(permissions);
  const authorization = new AuthorizationService(users, permissionService, roles);
  return { roles, permissions, rolePermissions, users, authorization };
}

export const rbac = createRbacServices();
export const authorizationMiddleware = createAuthorizationMiddleware(rbac.authorization);
