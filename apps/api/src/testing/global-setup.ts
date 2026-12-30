import { loadEnvFile } from "node:process";
import pg from "pg";
import { migrateDatabase } from "../database/migrate.js";

export const TEMPLATE = "callcenter_test_template";

/** Migrates one empty database. Each test file then copies it, so files never share data. */
export default async function setup() {
  if (!process.env.DATABASE_OWNER_URL) loadEnvFile(".env");
  const owner = new URL(process.env.DATABASE_OWNER_URL!);
  const api = new URL(process.env.DATABASE_URL!);
  const admin = new pg.Client({ connectionString: owner.href });
  await admin.connect();
  const { rows } = await admin.query<{ datname: string }>(
    "select datname from pg_database where datname like 'callcenter\\_test\\_%'",
  );
  for (const { datname } of rows) await admin.query(`drop database ${admin.escapeIdentifier(datname)} with (force)`);
  await admin.query(`create database ${TEMPLATE}`);
  await admin.end();
  owner.pathname = api.pathname = `/${TEMPLATE}`;
  await migrateDatabase(owner.href, api.href);
}
