import bcrypt from "bcrypt";
import { DEFAULT_BCRYPT_COST } from "../constants/index.js";

export function isBcryptInput(password: string) {
  return password.length > 0 && Buffer.byteLength(password, "utf8") <= 72 && !password.includes("\0");
}

export function isNewPassword(password: string) {
  return isBcryptInput(password) && password.trim().length > 0 && Array.from(password).length >= 12;
}

export async function hashPassword(password: string, cost = DEFAULT_BCRYPT_COST) {
  if (!Number.isInteger(cost) || cost < 10 || cost > 14) throw new Error("Unsupported bcrypt cost");
  if (!isNewPassword(password)) throw new Error("Password does not meet the hashing policy");
  return bcrypt.hash(password, cost);
}

export async function comparePassword(password: string, hash: string) {
  if (!isBcryptInput(password)) return false;
  return bcrypt.compare(password, hash);
}
