import { HttpException, HttpStatus } from "@nestjs/common";

/** An expected refusal. The message is written for the person using the product. */
export class AppError extends HttpException {
  constructor(
    status: HttpStatus,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message, status);
  }
}

export const notFound = (what: string) => new AppError(HttpStatus.NOT_FOUND, "not_found", `${what} was not found`);
export const conflict = (code: string, message: string, fields?: Record<string, string>) =>
  new AppError(HttpStatus.CONFLICT, code, message, fields);
export const forbidden = (code: string, message: string) => new AppError(HttpStatus.FORBIDDEN, code, message);

/** The name of the unique constraint an insert or update broke, if that is what went wrong. */
export function violatedConstraint(error: unknown): string | null {
  const source = error instanceof Error && error.cause ? error.cause : error;
  const { code, constraint } = (source ?? {}) as { code?: string; constraint?: string };
  return code === "23505" ? (constraint ?? "") : null;
}
