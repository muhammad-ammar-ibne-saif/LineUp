import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

/** Creates the restricted roles and API login, then applies migrations. Safe to run again. */
export async function migrateDatabase(ownerUrl: string, apiUrl: string): Promise<void> {
  const api = new URL(apiUrl);
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    const login = client.escapeIdentifier(decodeURIComponent(api.username));
    const password = client.escapeLiteral(decodeURIComponent(api.password));
    // One deployment migrates at a time, even when several instances start together.
    await client.query("select pg_advisory_lock(727100)");
    for (const role of ["app_auth", "app_tenant", "app_platform"]) {
      await client.query(
        `do $$ begin create role ${role} nologin nobypassrls; exception when duplicate_object then null; end $$`,
      );
    }
    await client.query(`do $$ begin create role ${login} login; exception when duplicate_object then null; end $$`);
    await client.query(
      `alter role ${login} with login noinherit nosuperuser nocreatedb nocreaterole nobypassrls password ${password}`,
    );
    await client.query(`grant app_auth, app_tenant, app_platform to ${login}`);
    await migrate(drizzle(client), { migrationsFolder: join(import.meta.dirname, "migrations") });
  } finally {
    await client.end();
  }
}
