import type { CookieOptions } from "express";

export const ACCESS_COOKIE = "accessToken";

export function accessCookieScope(production: boolean): CookieOptions {
  return { httpOnly: true, secure: production, sameSite: "lax", path: "/api/v1" };
}
