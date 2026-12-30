import { emailSchema, nameSchema, passwordSchema } from "@callcenter/contracts";
import { hashPassword } from "better-auth/crypto";
import pg from "pg";

/**
 * Creates the first platform owner. Uses the database owner login, so it can only be run by someone
 * who already controls the database. Reads BOOTSTRAP_EMAIL, BOOTSTRAP_NAME and BOOTSTRAP_PASSWORD.
 */
const email = emailSchema.parse(process.env.BOOTSTRAP_EMAIL);
const name = nameSchema.parse(process.env.BOOTSTRAP_NAME);
const password = await hashPassword(passwordSchema.parse(process.env.BOOTSTRAP_PASSWORD));

const client = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
await client.connect();
try {
  await client.query("begin");
  await client.query("lock table platform_admins in exclusive mode");
  const { rowCount } = await client.query("select 1 from platform_admins where role = 'owner'");
  if (rowCount) throw new Error("A platform owner already exists");
  const { rows } = await client.query<{ id: string }>(
    "insert into users (name, email, email_verified) values ($1, $2, true) returning id",
    [name, email],
  );
  const userId = rows[0]!.id;
  await client.query(
    "insert into accounts (user_id, account_id, provider_id, password) values ($1, $2, 'credential', $3)",
    [userId, userId, password],
  );
  await client.query("insert into platform_admins (user_id, role) values ($1, 'owner')", [userId]);
  await client.query("commit");
  console.log(`Platform owner created: ${email}. Sign in and turn on two-factor.`);
} finally {
  await client.end();
}
