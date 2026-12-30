import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  casing: "snake_case",
  schema: ["./src/database/identity.schema.ts", "./src/database/tenancy.schema.ts", "./src/database/billing.schema.ts", "./src/database/leads.schema.ts", "./src/database/calls.schema.ts"],
  out: "./src/database/migrations",
});
