import type { NextFunction, Request, Response } from "express";
import type { ApiError } from "@callcenter/contracts";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

function refuse(request: Request, response: Response, status: number, code: string, message: string) {
  response.status(status).json({ code, message, requestId: request.requestId ?? "" } satisfies ApiError);
}

/** Blocks cross-site form posts: a browser always sends Origin on these, and it must be ours. */
export function sameOriginOnly(webOrigin: string) {
  return (request: Request, response: Response, next: NextFunction) => {
    if (SAFE.has(request.method) || request.headers.origin === webOrigin) return next();
    refuse(request, response, 403, "wrong_origin", "This request did not come from the application");
  };
}

/**
 * Coarse limit per address and process, to absorb bursts. Sign-in has its own stricter limit in the
 * database, which holds across all instances.
 */
export function burstLimit({ windowMs, max }: { windowMs: number; max: number }) {
  const windows = new Map<string, { count: number; resetsAt: number }>();
  return (request: Request, response: Response, next: NextFunction) => {
    const now = Date.now();
    if (windows.size > 10_000) {
      for (const [key, window] of windows) if (window.resetsAt <= now) windows.delete(key);
    }
    const key = request.ip ?? "unknown";
    const current = windows.get(key);
    const window = current && current.resetsAt > now ? current : { count: 0, resetsAt: now + windowMs };
    window.count += 1;
    windows.set(key, window);
    if (window.count <= max) return next();
    response.setHeader("retry-after", Math.ceil((window.resetsAt - now) / 1000));
    refuse(request, response, 429, "too_many_requests", "Too many requests. Wait a moment and try again");
  };
}
