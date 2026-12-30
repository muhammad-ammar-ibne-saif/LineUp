import { HttpStatus, type PipeTransform } from "@nestjs/common";
import type { z } from "zod";
import { idSchema } from "@callcenter/contracts";
import { AppError } from "./errors.js";

/** Checks one input against its shared schema and reports problems by field name. */
export class Validate<T extends z.ZodType> implements PipeTransform<unknown, z.output<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.output<T> {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) fields[issue.path.join(".") || "form"] ??= issue.message;
    throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, "invalid", "Check the highlighted fields", fields);
  }
}

export const ValidId = new Validate(idSchema);
