import jwt from "jsonwebtoken";
import { z } from "zod";
import { ACCESS_TOKEN_SECONDS } from "../constants/index.js";
import { UnauthorizedError } from "../errors/index.js";

const algorithm = "HS256";
const digits = z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.int().positive());
const claims = z.object({
  sub: digits,
  sid: z.uuid(),
  type: z.literal("access"),
  iat: z.int().positive(),
  exp: z.int().positive(),
  iss: z.string(),
  aud: z.string(),
});

export function createAccessTokens(secret: string, issuer: string, audience: string) {
  if (!/^(?:[a-f\d]{2}){32,}$/i.test(secret) || !issuer.trim() || !audience.trim()) {
    throw new Error("Invalid access token configuration");
  }
  const key = Buffer.from(secret, "hex");
  return {
    sign(userId: number, sessionId: string, sessionExpiry: Date, now = new Date()) {
      const iat = Math.floor(now.getTime() / 1000);
      const exp = Math.min(iat + ACCESS_TOKEN_SECONDS, Math.floor(sessionExpiry.getTime() / 1000));
      if (!Number.isSafeInteger(userId) || userId < 1 || !z.uuid().safeParse(sessionId).success ||
          !Number.isSafeInteger(exp) || exp <= iat) throw new Error("Invalid access token session");
      return {
        token: jwt.sign({ sid: sessionId, type: "access", iat, exp }, key, {
          algorithm, issuer, audience, subject: String(userId),
        }),
        expiresAt: new Date(exp * 1000),
      };
    },
    verify(token: string, now = new Date()) {
      try {
        const clockTimestamp = Math.floor(now.getTime() / 1000);
        const result = claims.parse(jwt.verify(token, key, { algorithms: [algorithm], issuer, audience, clockTimestamp }));
        if (result.iat > clockTimestamp || result.exp <= result.iat ||
          result.exp - result.iat > ACCESS_TOKEN_SECONDS) throw new UnauthorizedError();
        return { userId: result.sub, sessionId: result.sid };
      } catch {
        throw new UnauthorizedError();
      }
    },
  };
}
