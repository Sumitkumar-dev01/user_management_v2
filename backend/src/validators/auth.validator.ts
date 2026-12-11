import { z } from "zod";
import { isBcryptInput, isNewPassword } from "../utils/index.js";

const email = z.string().trim().toLowerCase().max(255).pipe(z.email());

export const registerSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  email,
  password: z.string().refine(isNewPassword),
  confirmPassword: z.string().refine(isNewPassword),
}).refine(({ password, confirmPassword }) => password === confirmPassword, {
  path: ["confirmPassword"],
  message: "Passwords must match",
});

export const loginSchema = z.strictObject({
  email,
  password: z.string().refine(isBcryptInput),
});
