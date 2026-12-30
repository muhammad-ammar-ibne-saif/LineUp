import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from "@nestjs/common";
import type { Request, Response } from "express";
import type { ApiError } from "@callcenter/contracts";
import { AppError } from "./errors.js";
import { logger } from "./logger.js";

/** One error shape for every response. Unexpected errors are logged in full and described to nobody. */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const requestId = http.getRequest<Request>().requestId ?? "";
    if (response.headersSent) return;

    if (error instanceof AppError) {
      const body: ApiError = { code: error.code, message: error.message, requestId, fields: error.fields };
      response.status(error.getStatus()).json(body);
      return;
    }
    const status = httpStatus(error);
    if (status >= 500) logger.error({ requestId, err: error }, "unhandled error");
    const body: ApiError =
      status >= 500
        ? { code: "internal", message: "Something went wrong on our side", requestId }
        : { code: "bad_request", message: status === 404 ? "Not found" : "The request could not be read", requestId };
    response.status(status).json(body);
  }
}

function httpStatus(error: unknown): number {
  if (error instanceof HttpException) return error.getStatus();
  // Body parser errors carry their own 4xx status, for example for malformed JSON.
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500 ? status : 500;
}
