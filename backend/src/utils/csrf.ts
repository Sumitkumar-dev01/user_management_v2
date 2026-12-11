import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export function createCsrfCredentials(secret: string, lifetimeSeconds: number) {
  const key = Buffer.from(secret, "hex");
  function signature(sessionId: string, expires: number, nonce: string) {
    return createHmac("sha256", key).update(JSON.stringify(["csrf-v1", sessionId, expires, nonce])).digest();
  }
  return {
    sign(sessionId: string, accessExpiry: Date, now: Date) {
      const current = Math.floor(now.getTime() / 1000);
      const expires = Math.min(current + lifetimeSeconds, Math.floor(accessExpiry.getTime() / 1000));
      if (expires <= current) throw new Error("Invalid CSRF expiry");
      const nonce = randomBytes(18).toString("base64url");
      return `v1.${expires}.${nonce}.${signature(sessionId, expires, nonce).toString("base64url")}`;
    },
    verify(token: string, sessionId: string, now = new Date()) {
      const parts = token.length <= 100 && /^v1\.([1-9]\d{0,12})\.([\w-]{24})\.([\w-]{43})$/.exec(token);
      if (!parts) return false;
      const expires = Number(parts[1]);
      if (expires <= Math.floor(now.getTime() / 1000)) return false;
      const supplied = Buffer.from(parts[3], "base64url");
      const expected = signature(sessionId, expires, parts[2]);
      return supplied.length === expected.length && supplied.toString("base64url") === parts[3] &&
        timingSafeEqual(supplied, expected);
    },
  };
}
