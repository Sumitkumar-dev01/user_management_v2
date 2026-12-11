import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { ZodError } from "zod";
import { prisma } from "../src/config/database.js";
import { env } from "../src/config/env.js";
import { BadRequestError, ConflictError } from "../src/errors/index.js";
import { RbacCatalogRepository, RoleRepository, UserRepository } from "../src/repositories/index.js";
import { bootstrapFirstSuperAdmin } from "../src/services/index.js";
import { bootstrapSuperAdminSchema } from "../src/validators/index.js";

async function readBootstrapInput(target: string) {
  let hidden = false;
  const output = new Writable({
    write(chunk, _encoding, callback) {
      if (hidden) callback();
      else process.stdout.write(chunk, callback);
    },
  });
  const terminal = process.stdin.isTTY && process.stdout.isTTY;
  const prompts = terminal ? createInterface({ input: process.stdin, output, terminal: true }) : undefined;
  const cancel = new AbortController();
  prompts?.once("SIGINT", () => prompts.close());
  prompts?.once("close", () => cancel.abort());

  async function read(value: string | undefined, label: string, secret = false) {
    if (value || !prompts) return value;
    hidden = secret;
    if (secret) process.stdout.write(label);
    try {
      return await prompts.question(secret ? "" : label, { signal: cancel.signal });
    } finally {
      hidden = false;
      if (secret) process.stdout.write("\n");
    }
  }

  try {
    const confirmation = await read(process.env.BOOTSTRAP_CONFIRM_DATABASE, `Type ${JSON.stringify(target)} to confirm the MySQL target: `);
    if (confirmation?.trim() !== target) {
      throw new BadRequestError(`Set BOOTSTRAP_CONFIRM_DATABASE to the configured MySQL target ${JSON.stringify(target)}.`);
    }
    const name = await read(process.env.BOOTSTRAP_SUPER_ADMIN_NAME, "Super Admin name: ");
    const email = await read(process.env.BOOTSTRAP_SUPER_ADMIN_EMAIL, "Super Admin email: ");
    const verifiedEmail = await read(process.env.BOOTSTRAP_VERIFIED_EMAIL, "Retype the email whose ownership you verified: ");
    const password = await read(process.env.BOOTSTRAP_SUPER_ADMIN_PASSWORD, "New Super Admin password (hidden): ", true);
    return { input: bootstrapSuperAdminSchema.parse({ name, email, password }), verifiedEmail };
  } catch (error) {
    if (cancel.signal.aborted) throw new BadRequestError("Super Admin bootstrap cancelled.");
    throw error;
  } finally {
    prompts?.close();
  }
}

async function main() {
  const url = new URL(env.DATABASE_URL);
  const target = `${url.hostname}:${url.port || 3306}/${decodeURIComponent(url.pathname.slice(1))}`;
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--show-target") {
    console.log(target);
    return;
  }
  if (args.length) {
    throw new BadRequestError("Bootstrap accepts credentials only through its documented environment variables.");
  }
  const { input, verifiedEmail } = await readBootstrapInput(target);
  await bootstrapFirstSuperAdmin(input, verifiedEmail, (run) => prisma.$transaction((tx) => run({
    roles: new RoleRepository(tx),
    users: new UserRepository(tx),
    catalog: new RbacCatalogRepository(tx),
  }), { isolationLevel: "ReadCommitted", timeout: 10000 }), env.BCRYPT_COST);
  console.log("Initial Super Admin created.");
}

try {
  await main();
} catch (error) {
  if (error instanceof ZodError) {
    console.error("Invalid bootstrap inputs:", [...new Set(error.issues.map(({ path }) => path[0]))].join(", "));
  } else {
    console.error(error instanceof BadRequestError || error instanceof ConflictError
      ? error.message : "Super Admin bootstrap failed.");
  }
  process.exitCode = 1;
} finally {
  delete process.env.BOOTSTRAP_SUPER_ADMIN_PASSWORD;
  await prisma.$disconnect();
}
