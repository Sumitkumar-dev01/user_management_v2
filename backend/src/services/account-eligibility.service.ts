import { isRoleName, ROLES } from "../constants/index.js";
import type { AuthorizationAccount } from "../interfaces/index.js";

export function accountAccess(account: AuthorizationAccount) {
  const role = account.role.name;
  if (!isRoleName(role) || account.deletedAt || !account.emailVerifiedAt || account.accountStatus !== "ACTIVE") {
    return "denied";
  }
  if (role !== ROLES.USER) return account.approvalStatus === "NOT_REQUIRED" ? "full" : "denied";
  if (account.approvalStatus === "APPROVED") return "full";
  if (account.approvalStatus === "PENDING" || account.approvalStatus === "REJECTED") return "restricted";
  return "denied";
}
