import { existsSync } from "node:fs";
import { resolve } from "node:path";
import EmbeddedPostgres from "embedded-postgres";

/** PostgreSQL for development, without Docker. Data lives in `.postgres` next to this package. */
const owner = new URL(process.env.DATABASE_OWNER_URL!);
const databaseDir = resolve(import.meta.dirname, "../.postgres");
const server = new EmbeddedPostgres({
  databaseDir,
  user: owner.username,
  password: owner.password,
  port: Number(owner.port),
  persistent: true,
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
  postgresFlags: ["-c", "listen_addresses=127.0.0.1", "-c", "shared_buffers=64MB"],
  onLog: () => {},
});

const isNew = !existsSync(resolve(databaseDir, "PG_VERSION"));
if (isNew) await server.initialise();
try {
  await server.start();
} catch {
  console.error(`PostgreSQL could not start. Is it already running, or is port ${owner.port} in use?`);
  process.exit(1);
}
if (isNew) await server.createDatabase(owner.pathname.slice(1));
console.log(`PostgreSQL ready on port ${owner.port}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void server.stop().then(() => process.exit(0)));
}
