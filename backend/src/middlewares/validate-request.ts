import type { RequestHandler, Response } from "express";
import type { ParamsDictionary, Query } from "express-serve-static-core";
import { z } from "zod";
import { ValidationError } from "../errors/index.js";

type Location = "body" | "params" | "query";
type Schemas = Partial<Record<Location, z.ZodType>>;
type Validated<S extends Schemas> = {
  [K in keyof S]: S[K] extends z.ZodType ? z.output<S[K]> : never;
};
type ValidatedLocals<S extends Schemas> = { validated: Validated<S> };

export type ValidatedResponse<S extends Schemas> = Response<unknown, ValidatedLocals<S>>;

export function validateRequest<const S extends Schemas>(
  schemas: S,
): RequestHandler<ParamsDictionary, unknown, unknown, Query, ValidatedLocals<S>> {
  return (request, response, next) => {
    const parsed: Partial<Record<Location, unknown>> = {};
    const details: NonNullable<ValidationError["details"]> = [];

    for (const location of ["body", "params", "query"] as const) {
      const schema = schemas[location];
      if (!schema) continue;
      const result = schema.safeParse(request[location]);
      if (result.success) {
        parsed[location] = result.data;
      } else {
        details.push(...result.error.issues.map((issue) => ({
          location,
          path: typeof issue.path[0] === "string" && schema instanceof z.ZodObject &&
            Object.hasOwn(schema.shape, issue.path[0]) ? issue.path[0] : "",
          code: issue.code,
        })));
      }
    }

    if (details.length) return next(new ValidationError(details));
    // Every supplied schema has produced its output by this point.
    response.locals.validated = parsed as Validated<S>;
    next();
  };
}
