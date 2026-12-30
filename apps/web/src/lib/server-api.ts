import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { ApiError } from "@callcenter/contracts";
import { apiUrl } from "./api-url";

/** Reads from the API as the current person. Refusals go to the page that explains or fixes them. */
export const api = cache(async <T>(path: string): Promise<T> => {
  const incoming = await headers();
  const response = await fetch(apiUrl(`/api${path}`), {
    cache: "no-store",
    headers: {
      cookie: incoming.get("cookie") ?? "",
      "x-forwarded-for": incoming.get("x-forwarded-for") ?? "",
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (response.ok) return (await response.json()) as T;
  const error = (await response.json().catch(() => null)) as ApiError | null;
  if (response.status === 401) redirect("/sign-in");
  if (response.status === 404 || response.status === 422) notFound();
  if (error?.code === "two_factor_required") redirect("/account?setup=required");
  if (response.status === 403 && error) redirect(`/unavailable?reason=${error.code}`);
  throw new Error(`API ${response.status} on ${path} (request ${error?.requestId ?? "unknown"})`);
});

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Passes on only the list filters the API understands. */
export async function listQuery(searchParams: SearchParams) {
  const params = await searchParams;
  const read = (key: string) => (typeof params[key] === "string" ? params[key].trim() : "");
  const query = { search: read("search"), status: read("status"), page: /^\d{1,4}$/.test(read("page")) ? read("page") : "" };
  const string = new URLSearchParams(Object.entries(query).filter(([, value]) => value)).toString();
  return { ...query, string: string ? `?${string}` : "" };
}
