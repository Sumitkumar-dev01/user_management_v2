import type { z } from "zod";
import type { loginSchema, registerSchema } from "../validators/auth.validator.js";

export type RegisterInput = z.output<typeof registerSchema>;
export type LoginInput = z.output<typeof loginSchema>;
