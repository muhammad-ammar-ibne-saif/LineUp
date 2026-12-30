import { HttpStatus } from "@nestjs/common";
import type { Request } from "express";
import { AppError } from "./errors.js";

/** Reads an uploaded file into memory and gives up as soon as it is too large. */
export async function readBody(request: Request, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) {
      throw new AppError(HttpStatus.PAYLOAD_TOO_LARGE, "file_too_large", "Files can be up to 5 MB. Split this one");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
