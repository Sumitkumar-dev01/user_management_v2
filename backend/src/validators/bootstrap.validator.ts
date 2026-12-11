import { z } from "zod";
import { isNewPassword } from "../utils/index.js";

export const bootstrapSuperAdminSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().max(255).pipe(z.email()),
  password: z.string().refine(isNewPassword),
});
