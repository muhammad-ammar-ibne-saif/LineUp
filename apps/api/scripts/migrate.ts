import { migrateDatabase } from "../src/database/migrate.js";

await migrateDatabase(process.env.DATABASE_OWNER_URL!, process.env.DATABASE_URL!);
console.log("Database is up to date");
