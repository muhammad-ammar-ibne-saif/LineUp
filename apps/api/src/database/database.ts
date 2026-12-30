import { Inject, Injectable, type OnApplicationShutdown } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { CONFIG, type Config } from "../common/config.js";
import { logger } from "../common/logger.js";
import * as schema from "./schema.js";

type Client = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Client["transaction"]>[0]>[0];

@Injectable()
export class Database implements OnApplicationShutdown {
  private readonly pool: pg.Pool;
  private readonly authPool: pg.Pool;
  private readonly client: Client;
  /** For Better Auth only: every connection is locked to the identity tables. */
  readonly auth: Client;

  constructor(@Inject(CONFIG) config: Config) {
    const shared = { connectionString: config.DATABASE_URL, statement_timeout: 10_000, connectionTimeoutMillis: 5_000 };
    this.pool = new pg.Pool({ ...shared, max: config.DATABASE_POOL_SIZE });
    this.authPool = new pg.Pool({ ...shared, max: config.DATABASE_POOL_SIZE, options: "-c role=app_auth" });
    for (const pool of [this.pool, this.authPool]) {
      // Without a listener, one dropped idle connection would stop the whole process.
      pool.on("error", (error) => logger.warn({ err: error }, "idle database connection lost"));
    }
    this.client = drizzle(this.pool, { schema, casing: "snake_case" });
    this.auth = drizzle(this.authPool, { schema, casing: "snake_case" });
  }

  /** Runs work that can only see and change one call center's rows. */
  tenant<T>(tenantId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.client.transaction(async (tx) => {
      await tx.execute(sql`set local role app_tenant`);
      await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
      return work(tx);
    });
  }

  /** Runs control center work across all call centers. */
  platform<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.client.transaction(async (tx) => {
      await tx.execute(sql`set local role app_platform`);
      return work(tx);
    });
  }

  async ping(): Promise<void> {
    await this.client.execute(sql`select 1`);
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([this.pool.end(), this.authPool.end()]);
  }
}
