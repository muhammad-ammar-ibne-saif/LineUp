import { sql } from "drizzle-orm";
import { pgPolicy, pgRole } from "drizzle-orm/pg-core";

/**
 * The API logs in as a role that can read nothing. Each transaction switches to one of these:
 * - app_auth: identity tables only
 * - app_tenant: one call center's rows, chosen by `app.tenant_id`
 * - app_platform: the platform control center
 * A query that forgets to choose fails instead of leaking.
 */
export const authRole = pgRole("app_auth").existing();
export const tenantRole = pgRole("app_tenant").existing();
export const platformRole = pgRole("app_platform").existing();

export const currentTenant = sql`nullif(current_setting('app.tenant_id', true), '')::uuid`;

/** Tenants only reach their own rows; the platform reaches all of them. */
export const tenantIsolation = (table: string) => [
  pgPolicy(`${table}_tenant`, {
    to: tenantRole,
    for: "all",
    using: sql`tenant_id = ${currentTenant}`,
    withCheck: sql`tenant_id = ${currentTenant}`,
  }),
  pgPolicy(`${table}_platform`, { to: platformRole, for: "all", using: sql`true`, withCheck: sql`true` }),
];
