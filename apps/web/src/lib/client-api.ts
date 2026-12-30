import type { ApiError } from "@callcenter/contracts";

export class RequestFailed extends Error {
  constructor(
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

export async function send<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const isFile = body instanceof Blob;
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: { "content-type": isFile ? "application/octet-stream" : "application/json" },
      body: isFile ? body : JSON.stringify(body ?? {}),
    });
  } catch {
    throw new RequestFailed("No connection. Check your internet and try again");
  }
  const data: unknown = await response.json().catch(() => null);
  if (response.ok) return data as T;
  const error = data as Partial<ApiError> | null;
  if (response.status === 429) throw new RequestFailed("Too many attempts. Wait a few minutes and try again");
  throw new RequestFailed(error?.message ?? "Something went wrong. Try again", error?.fields);
}

/** Only addresses inside this site, so a crafted link cannot send someone elsewhere after sign-in. */
export function safePath(path: string | null | undefined): string {
  if (!path?.startsWith("/")) return "/";
  const url = new URL(path, "http://internal");
  return url.origin === "http://internal" ? url.pathname + url.search : "/";
}
