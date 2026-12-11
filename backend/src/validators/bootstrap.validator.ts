import { z } from "zod";

export const bootstrapSuperAdminSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().max(255).pipe(z.email()),
  password: z.string().refine((password) =>
    password.trim().length > 0 && Array.from(password).length >= 12 &&
    Buffer.byteLength(password, "utf8") <= 72 && !password.includes("\0")),
});
