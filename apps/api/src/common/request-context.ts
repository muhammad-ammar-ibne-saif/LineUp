import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { PlatformRole, Workspace } from "@callcenter/contracts";
import { logger } from "./logger.js";

export interface Viewer {
  id: string;
  name: string;
  email: string;
  twoFactorEnabled: boolean;
}

declare module "express" {
  interface Request {
    requestId?: string;
    viewer?: Viewer;
    platformRole?: PlatformRole;
    workspace?: Workspace;
  }
}

/** Who did something and from where. Every audited change needs one. */
export interface Actor {
  userId: string;
  name: string;
  ipAddress: string | null;
  requestId: string;
}

/** Gives each request an ID and writes one log line when it finishes. */
export function requestContext(request: Request, response: Response, next: NextFunction): void {
  const requestId = randomUUID();
  const started = performance.now();
  request.requestId = requestId;
  response.setHeader("x-request-id", requestId);
  response.on("finish", () => {
    logger.info(
      {
        requestId,
        method: request.method,
        // The invitation token is part of the path, so it must not reach the logs.
        path: request.originalUrl.split("?")[0]!.replace(/(\/invitations\/)[^/]+/, "$1[token]"),
        status: response.statusCode,
        ms: Math.round(performance.now() - started),
        userId: request.viewer?.id,
        tenantId: request.workspace?.id,
      },
      "request",
    );
  });
  next();
}
